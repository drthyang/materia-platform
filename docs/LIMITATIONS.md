# Limitations

## Scope statement

> This package is an early browser-native refinement workbench for transparent
> model building, simulation, and basic constrained refinement. Results intended
> for publication must be validated against established tools and expert
> crystallographic judgment.

This statement also appears in the app and in the README.

## How to read this page

Each area below has up to three lists:

- **Supported** — implemented and tested.
- **Approximate** — works, but with a simplification to keep in mind when you
  interpret the result.
- **Not yet** — not implemented. The order of this work is in
  [ROADMAP.md](./ROADMAP.md).

A feature counts as **validated** only when [VALIDATION.md](./VALIDATION.md)
records a test or an external comparison for it. Everything else is
approximate, however plausible its output looks.

## At a glance

| Area | Supported | Largest gaps |
| --- | --- | --- |
| [Powder](#powder-diffraction) | X-ray and neutron; constant wavelength and TOF; multi-phase; Le Bail | Spherical-harmonic texture; a joint fit of several banks; Ikeda–Carpenter TOF peak shape |
| [Single crystal](#single-crystal) | F² refinement with merging and extinction; magnetic supercell merge | Reliable `.hkl`/`.fcf` loading; twinning; absorption correction |
| [Magnetic](#magnetic-structures) | One propagation vector (k = 0, commensurate or incommensurate); subgroup candidates with BNS/OG labels | Multi-k and the star of k; harmonics and superspace; refining a self-conjugate k, or k on single-crystal data |
| [PDF and mPDF](#real-space-pdf-and-magnetic-pdf) | Neutron and X-ray G(r); multi-phase; magnetic PDF; Γ symmetry modes | Zone-boundary modes; a correlated-error likelihood; data reduction |
| [Uncertainty](#uncertainty-and-posterior-sampling) | Least-squares esds and correlations; posterior sampling (prototype) | Correlated residuals; comparing models |
| [Files](#input-and-output) | CIF, mCIF, project files, report, FullProf and GSAS-II cross-check bundles, a PDFgui / diffpy-CMI bundle for a PDF | Single-crystal and multi-phase `.pcr`; geometry tables in the report |

## Refinement engine

**Supported**
- Local Levenberg–Marquardt least squares with bounds, ties, restraints, esds
  and correlations ([REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md)).
- Exact derivatives for linear parameters: scale, background, magnetic scale.
- Protection against false minima: automatic starting values for the background
  and zero shift; seeded multi-start searches (Prefit / Escape min), including
  for magnetic moments (`restarts` in the agent tools); and, in the agent tools,
  a staged sequence that fixes a newly freed parameter again when it makes the
  fit degenerate.

- An isotropic B that refines to its lower bound (0) on the powder page gets
  ranked options with a warning, never a silent change: a tie to a site of the
  same element that refined sensibly (preferred), ties to other cations of the
  same coordination (labelled alternatives with a caution), and the starting
  structure's B (an alternative). The user picks one in the notice; the
  Agent's `apply_adp_proposal` picks one from the list, shown on its card for
  the user to change or decline, or applied as the Agent's recorded choice in
  auto mode. Applied, it is a tie or a held value like any other, listed under
  Limitations in the report and reported by `assess_refinement`.

**Approximate**
- An atom's coordinate or U tensor that several refined modes move has their esds
  added in quadrature: the correlation between modes that refine on their own is
  ignored, in the structure tables, the CIF and the report. So is that between
  modes tied to different combinations with a refined row in common. Modes tied
  to one row, or to the same combination, are exact.
- The B-at-0 rule's starting-structure value (rule B) is used as it stands,
  with no temperature adjustment: the app has no model of B against
  temperature. Its coordination match (a cross-cation tie) counts a cation's ligands
  within the coordination shell (`coordinationShells`), not bond valences.
- Fits fall back to central finite differences for every non-linear parameter
  with no validated analytic column — powder coordinates, cell, profile, zero
  shift and moments among them.
- Validated analytic derivatives are used where they exist — powder occupancy
  and isotropic B; PDF Qdamp, Qbroad, δ1, δ2, particle diameter, occupancy,
  isotropic B, anisotropic U and symmetry-mode position shifts. Every serial fit
  (the worker runners and the agent tools) and the pool-parallel PDF fits take
  them; pooled powder fits do not, because a powder analytic column costs a full
  pattern synthesis on the driver thread where the fused PDF pass costs one
  traversal for all of them.

**Not yet**
- Global optimization. The engine is local, so it needs a reasonable starting
  model.
- The B-at-0 rule's last step (rule C), a documented typical B for the element
  at the measurement temperature: the repository holds no such table from a
  citable source, so no value is proposed (and no arbitrary floor). The rule
  also runs on the powder page only: a single-crystal B at 0 gets the
  existing at-bound reading, a single-crystal tensor that is not positive
  definite stays a hard flag, and on the PDF page a U at 0 points first at a
  correlated-motion term (δ1/δ2), as before. The MCP `assess_refinement` takes
  no proposals yet.

## Uncertainty and posterior sampling

**Supported**
- Least-squares esds and parameter correlations.
- Bayesian posterior sampling, as a prototype: the Posterior view on the powder
  and PDF pages, the in-app Agent's `sample_posterior` on both, and the MCP
  `sample_posterior` for PDF and powder fits. Two samplers:
  - an ensemble (stretch-move) sampler, which runs on the worker pool and
    accepts any problem;
  - a gradient-based NUTS sampler, for single-phase PDF fits only.
- Four noise models: `poisson` for raw counts, `fixed` for trustworthy σ,
  `studentT` for outliers, and `marginalized` (the default) for an unknown error
  scale.

**Approximate**
- Every noise model treats residuals as independent from point to point. For
  G(r) that is not true — the finite-Qmax Fourier transform correlates
  neighbouring points — so credible intervals are relative to the chosen noise
  model, not a rigorous likelihood.
- NUTS runs in-process, one chain after another, not on the worker pool. Where
  no analytic gradient exists (cell, sratio/rcut, tied parameters, multi-phase
  problems) it uses finite differences, at their cost.
- Sampling parameters that move atoms (cell, positions) rebuilds the pair list
  at every step, so it is much slower than sampling scales or envelopes. The
  Posterior view therefore runs 400 steps at a time, with a Continue button.
- `poisson` and `studentT` work with the ensemble sampler only. Do not combine
  `poisson` with restraints: restraints are Gaussian pseudo-observations.

**Not yet**
- A correlated-residual model, and a covariance propagated from the F(Q)
  reduction ([PDF roadmap §8](./PDF_MPDF_ROADMAP.md#8-scientific-caveats--honesty-statement)).
- Model evidence (for example nested sampling). A posterior compares parameter
  values within one model, not one model with another.
- A corner plot in the workbench. The Posterior view shows each parameter's
  marginal; the sample correlation matrix is in the `sample_posterior` agent-tool
  output.
- Posterior sampling of a magnetic PDF fit through the `sample_posterior` agent
  tool. The PDF page can sample one, with the ensemble sampler.

## GPU acceleration

**Supported**
- WebGPU kernels for the nuclear and the magnetic structure-factor sums.
  Profile synthesis runs on the CPU.
- The powder page uses the nuclear kernel automatically when the browser
  supports WebGPU, for single-phase constant-wavelength fits without a magnetic
  model. A time-of-flight fit, and every other fit, runs on the CPU.

**Approximate**
- The kernels compute in f32, so they agree closely with the f64 CPU path but
  not bit for bit: within 1e-6 relative for structure factors. That does not
  bound the error of a fit. Its derivative columns are differences of two
  patterns a step apart, and at the engine's step of about 1e-5·|p| the f32
  round-off showed: B_iso columns tens of per cent off, and with them the esds
  and, to a fraction of an esd or more, the values. A fit on the kernel now
  differences its B_iso, U, occupancy and position columns over a step 100 to
  500 times wider. Measured on three synthetic constant-wavelength patterns,
  the columns are then 0.001–0.24 % from the f64 ones, the esds within 0.11 %
  and the values within 0.013 esd of the f64 fit (they were up to 20 % and
  1.65 esd). The f64 CPU path stays the reference, and is what to quote from:
  turn the header's GPU chip off
  ([VALIDATION.md](./VALIDATION.md#gpu-acceleration-precision)).

**Not yet**
- The magnetic kernel inside magnetic refinement.

## 3D views

**Supported**
- The 3D models (structure, moments, distortion-mode arrows) are drawn with
  WebGL 2. Nothing else needs it: refinement, the plots, the symmetry tools
  and every export work in a browser without WebGL.

**Not yet**
- A drawing without WebGL. Where the browser gives no WebGL context (graphics
  acceleration off, a blocked GPU, some remote desktops) each 3D card shows
  "3D view unavailable" with how to check behind its "?" (`chrome://gpu`;
  Firefox `about:support`), and no model.

## Symmetry

**Supported**
- All 230 space groups in all 564 settings gemmi tabulates (both origin
  choices, H and R axes, monoclinic and orthorhombic settings), plus the
  operation list read from a CIF. Systematic absences are generated from the
  operations.
- The setting is never guessed. A CIF without operations whose symbol or number
  fits several settings (e.g. "F d -3 m") must say which — a Hall symbol, a
  suffix ("F d -3 m:2", ICSD "Z"), or the user's choice when loading; the cell
  decides H vs R axes. An unknown symbol is an error, not P1. So is a CIF with
  no symmetry at all; it loads as P1 only when you choose that, because its
  atoms are the whole cell (diffpy writes such files).
- Magnetic subgroup candidates carry standard BNS/OG labels from a bundled
  ISO-MAG table of all 1651 groups (types I–IV). At a single-arm k ≠ 0 each is
  named from its group in the magnetic cell, a type-IV group, with its setting
  against the parent cell. A setting search also names candidates written in
  other settings: axis permutations, origin shifts, orthohexagonal C-centred
  cells, the cells of an F cubic parent, and the group's own conventional cells
  with the origin solved exactly ([MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md)).
  The candidates of a two-arm k are decorations of G_k, not magnetic space
  groups, and carry no BNS label; the magnetic space groups of a two-arm k
  (over G_{±k} in the supercell) are not enumerated yet.
- Representation analysis at any commensurate k, on the subgroup engine: the
  small representations of the little group (projective ones on the zone
  boundary of a non-symmorphic group, any little co-group), Γ_mag's
  multiplicities and basis vectors, and at a single-arm k each irrep's
  order-parameter directions with their isotropy subgroups, named as the
  magnetic-space-group candidates are (type IV in the magnetic cell at k ≠ 0)
  ([MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md#route-b--representation-analysis)).
- The little group of k, the one-arm/two-arm classification and the k-phase of
  every lattice translation use the parent's own lattice, centring translations
  included ([MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md)).

**Not yet**
- BNS/OG labels for monoclinic cell choices 2 and 3, for the reverse
  rhombohedral setting, and for sub-cells of I- or C-centred parents.
- The magnetic groups of a two-arm k from representation analysis: its irreps
  and their complex basis vectors are listed, with no group, as on the
  magnetic-space-group route.
- Wyckoff letters beyond a curated set of groups. Multiplicities and site
  symmetries are available for all 230.

**Known issues**
- A k-point on a symmetry line, and any k-point of a non-cubic parent, is
  shown by its coordinates, such as (0, 0, ½), not by a letter. The irreps and
  subgroups at it are right; only the label is missing.

## Scattering tables

**Supported**
- Neutron coherent scattering lengths: Sears (1992) *Neutron News* via NIST,
  88 elements + D and 248 isotopes (Hf corrected to 7.77). Pu, Cm and Am need
  an explicit isotope: a mass number in the CIF type symbol, e.g. `239Pu`
  (likewise `2H`, `57Fe3+` for any tabulated isotope).
- X-ray form factors: Cromer–Mann coefficients for 98 neutral atoms H–Cf
  (Vol. C), each checked to give f(0) = Z.
- Anomalous X-ray scattering: f′ and f″ at the laboratory Kα lines (Cr to In,
  96 elements; Cromer & Liberman), added to the form factor in the powder and
  the single-crystal structure factor when the wavelength is within 0.5 % of
  a tabulated line. With a tube's Kα₁ + Kα₂ both lines take Kα₁'s values.
- Magnetic form factors: ⟨j0⟩ for 97 ions and ⟨j2⟩ for 95 (Vol. C). The
  tables support the dipole form for g ≠ 2, but calculations use ⟨j0⟩ only
  (see [Magnetic structures](#magnetic-structures)).
- Every table is generated from its cited source by a script in `scripts/`
  ([SCATTERING_TABLES.md](./SCATTERING_TABLES.md)).

**Not yet**
- Ionic X-ray form factors (neutral atoms only).
- Magnetic form factors for the 5d ions W–Ir (Kobayashi 2011).
- Anomalous scattering at any other wavelength (a synchrotron): the form
  factor is then f0 alone.

## Powder diffraction

**Low counts**
- **A fit of few counts per point reads low, unless you turn on the switch below.** The
  weights are 1/σ² with σ² the observed count (1 at zero counts), so a point
  that happened to come out low pulls harder than one that came out high. A
  flat background of 1 count reads 26 % low, of 2 counts 32 %, of 5 counts
  24 %, of 100 counts 1 %; on a background of 1 count the area of a peak 5
  counts high reads 25 % low, and of one 1 count high 38 %. The esds do not
  show it. Bin the data, count longer, or use the switch below, before
  trusting intensities (scale, B, occupancy, moments) there.
- **The switch "weights from the calculated curve"** (over the parameters;
  `set_weights` for the Copilot, `calculatedWeights` of MCP's
  `build_refinement`; off by default) takes σ² = max(y_calc, 1). A
  background of 1 to 100 counts then comes out within 1 to 2 % where the model
  is right. It is for raw counts only: whole numbers with no σ, or with σ = √y
  at every point; other data are refused with the reason.
  √y is judged to half a unit in the last decimal of the σ values, and whole σ
  must be √y exactly. The precision is read from the σ values themselves, as
  the most decimals any σ in the column shows. A σ column whose values all end
  in 0 at the last printed place is therefore judged one decimal coarser. A
  tiny file (counts 1, 1, 4, 4, 2 with σ 1.00, 1.00, 2.00, 2.00, 1.40) can
  then pass as raw counts, and a column printed 100.00… is read as whole
  numbers and refused. Real files of hundreds of points show their full
  precision. Keeping the printed decimals is left for the MATERIA audit.
  With it on:
  - **The 5σ rule, MATERIA's own**: a point more than 5 × √max(y_calc, 1) from
    the curve keeps the σ of its observed count. Without it two unmodelled peaks pulled a
    background 35 % up; with it 3 to 5 %, where the observed counts gave 2 % at
    100 counts and hid it under their own bias at a few.
  - **The floor of 1**: below about 1 count per point the weights are floored at
    1, so the fit is close to, not exactly at, the Poisson best fit. Values stay
    right; on a background of 0.3 counts the esd of a peak's height is about a
    third too small, and the GoF of a right model 0.6.
  - **wR and GoF are of the curve they belong to**: two models of one low-count
    pattern are scored with slightly different weights, and neither can be
    compared with a wR by the observed counts. A better fit can have a higher wR:
    staged fits, restarts and the magnetic ranking compare the misfit the fit
    minimises (the Poisson deviance, but for the two rules above) instead.
  - The Le Bail step of the Prefit and MCP's cell check, which refine the cell
    from peak positions, still weigh by the observed counts.
  - The files for FullProf and GSAS-II carry √y_obs, and those programs weigh by
    it: at low counts they read lower than a fit with the switch on. The
    bundle's README and its CIF say which weights MATERIA used.
  - Data that are not raw counts keep the bias: the calculated curve alone does
    not give the variance of a point divided by a spectrum.
- Zeros of raw counts are fitted. Before 2026-12-22 zeros were left out of the
  fit, wR, GoF and the point count where there were five or more of them and 0
  was the commonest value at or below 0, which kept the high side of the noise
  only.
- **Zeros in other data are left out**, also those with an error of their own:
  in a pattern divided by a spectrum or a monitor, or with the background taken
  off, the size of one count is not known for a zero. A file counts as raw
  counts where its errors are √y (exact, or rounded to one decimal or more), or
  where it has no errors and only whole numbers, and where it has no negative
  value but a mask in blocks. Leaving zeros out makes a low-count pattern read
  high; load the raw counts to fit them. Whole numbers that are not counts
  (counts times 100) without errors cannot be told from counts, and raw counts
  with errors rounded to whole numbers can be taken for other data.
- **A repeated negative value** is taken for a mask, as GSAS's −3: the one most
  common negative value, where it comes five times or more. Two limits: a file
  with a second mask value has that one fitted (six −3 are left out and five −4
  beside them are not), and a background-subtracted pattern in whole numbers
  loses its commonest negative value. The page names the value left out; set the
  fit range, or take the points out of the file.
- **Zeros judged padding** are left out: a run where run length × the lower of
  the medians of the 20 points on each side is above 20 counts (true counts
  would do that once in 5·10⁸ runs), also with a few stray counts in it where
  it starts at a step down from 10 counts or more. The page says how many, and
  that it is a judgment. It is MATERIA's own rule, from no other program, and
  it fails both ways:
  - padding beside a low background is kept and pulls the fit down (five zeros
    after a background of 3 counts; with stray counts in it, beside fewer than
    about 20 counts);
  - true zeros at an end of the pattern are left out where the counts rise at
    once (ten zeros, then a flank of 5 counts);
  - true zeros between two broad peaks on a background near 0 are left out in
    part (about 5 % of them at 0.02 counts).

  There is no way yet to keep zeros judged padding, or to leave out padding the
  rule kept in the middle of a pattern. The fit range leaves out padding at an
  end; it does not bring back zeros left out, because the selection is made on
  the whole pattern first.
- Other programs, for y ≤ 0: TOPAS's default weighting is 1/max(Y_obs, 1);
  FullProf sets y to 1 for several INSTRM types; GSAS-II's main readers give
  weight 0, a few weight 1. The GSAS readers here follow GSAS-II and drop a
  histogram's empty channels.

**Supported**
- Reflection lists are complete: every (hkl) with d ≥ d_min, found with exact
  per-axis index bounds (|h| ≤ a/d_min). A list is never truncated; a cell and
  range needing more than 300 000 reflection families (or 6×10⁷ index triples,
  or an index above 2047) is an error naming the cell, as a typo'd or diverged
  cell usually is. The lines just past the data's end whose peaks reach in count
  too, so a very large cell can be refused although the data's own range fits:
  F m -3 m with a = 170 Å at 1.54 Å, data to 90° and peaks 3° wide (7.8×10⁷
  triples), or P -1 with a = 56.7 Å at a width of 0.1° (295 607 families in the
  data's own range).
- Where d_min is: on time of flight, below the fit window's short-d edge the
  list holds every reflection whose own peak support still reaches the edge,
  in one unbroken run down from it (the lines just outside the window are
  drawn, so every point in it has all its lines; the support is 20 peak
  widths, and a Lorentzian's far tail, which is drawn further for the lines
  in the list, does not lengthen it), never lower than half the edge's d.
  Reflections just above a d where an instrument file's β polynomial falls to
  zero are not counted in that run: their decay length 1/β runs away there,
  so by the support alone they would reach any window, but those decay
  constants are an extrapolation of the file, not a measured profile (NOMAD
  bank 5 below d 0.269 Å). They are drawn only where the list reaches them
  anyway (the whole pattern, or a window whose edge lies below d 0.331 Å on
  that bank: there the two runs join, and the list's start steps from d
  0.284 Å to the file's stop at 0.266 Å, the one step left in a list's end
  as the window's edge moves). The list is stopped earlier only where the peak terms give no
  peak (σ², α or β not positive below some d: an instrument file's
  polynomials past the range its standard covered); at constant wavelength,
  the data's end and the lines past it whose peaks reach in, to 170° at most;
  for X-rays never
  below 0.25 Å (sin θ/λ = 2.0 Å⁻¹, the range the four-Gaussian form factors
  are valid over). The points a list does not reach are left out of the fit and
  of wR, GoF and the point count, and the page says where the list stops and
  why. Magnetic satellites keep d ≥ 0.5 Å on
  time of flight. A fresh page fits the whole pattern; when the window reaches
  well below the last resolved lines (spacing under one line width, binning
  included), the page and `check_fit_range` suggest trimming it there, which
  is faster and changes nothing above. On time of flight the Prefit's Le Bail
  list and the tick rows take the same range.
- Constant-wavelength peaks: Gaussian or pseudo-Voigt, with Caglioti U/V/W
  widths, a Thompson–Cox–Hastings Lorentzian size/strain term, and
  Finger–Cox–Jephcoat axial asymmetry.
- Time-of-flight peaks: back-to-back exponential ⊗ Gaussian with d-dependent
  α/β/σ, placed by difC/difA/difB (GSAS-II convention). α/β/σ refine in the
  profile stage; difC/difA/difB start fixed at the instrument calibration,
  because they correlate strongly with the cell.
- With a GSAS-II TOF instrument file that carries the profile, the peak is
  GSAS-II's: back-to-back exponentials ⊗ pseudo-Voigt, every term of the file
  as read (alpha, beta-0, beta-1, beta-q, sig-0, sig-1, sig-2, sig-q, and the
  Lorentzian X, Y, Z), held; the sample's Lorentzian microstrain and size
  (GSAS-II's definitions, starting at GSAS-II's new-phase 1000 and 1 µm) and
  a Gaussian microstrain are rows beside them, and a profile stage refines the
  sample's rows. Where the file gives no positive width inside the data's
  d-range the reflections are not drawn and the Instrument card says where;
  at the short-d end the list stops there and the points below are not
  fitted. Just above such a d the decay rate β is small, so those few lines
  carry long tails as the file gives them.
  The Lorentzian tails are drawn out to where they hold less than 0.02 % of a
  peak; the first evaluation of such a pattern is slow, and later ones reuse
  the peaks that did not move.
- With a FullProf `.irf` (NPROF 9) that carries the profile, the peak is
  FullProf's as its documentation gives it: alph0, alph1, beta0, beta1, Sig-0,
  Sig-1, Sig-2 and Gam-1, Gam-2, Gam-0 as read, held, with a Gaussian
  microstrain row for the sample. This reading, its Lorentzian part and alph0
  above all, is not yet checked against a FullProf run; a negative Lorentzian
  width, on which the manual is silent, is taken as none. A resolution file
  written for Jana is read the same way and is not verified for Jana.
- Lorentz–polarization: neutron CW 1/(sin²θ cosθ); X-ray CW multiplied by the
  polarization factor (1−P)cos²2θ + P, with P from the instrument (0.5
  unpolarized, about 0.9–0.95 for a monochromated synchrotron beam); TOF ∝ d⁴.
  Constant per-bank prefactors are absorbed into the scale.
- Backgrounds: Chebyshev, cosine (Fourier) or power series, or linear or
  logarithmic interpolation between evenly spaced points, with an adjustable
  number of terms. POWGEN time-of-flight data start on log interpolation with
  3 points, recognized from the instrument file's text (POWGEN or PG3 in it)
  or, when that names no known instrument, a guess from the data file's name
  (`PG3_…` POWGEN, `NOM_…` NOMAD, any case; NOMAD has no default background
  of its own, so its guess only labels the Instrument card). An instrument file naming an
  instrument wins; the guess is never saved or reported as the instrument.
  Other data start on 4 Chebyshev terms. The Agent's `diagnose_fit` reads the
  count the points between the lines justify (BIC), with any excess there
  that no reflection explains left out as a line, not background; a hump wider
  than 24 line widths counts as background, and the points under the lines
  (a short-d stretch of overlapping TOF lines) say nothing of it. The
  Background group's own terms box does not warn.
- Corrections: March–Dollase preferred orientation (averaged over each
  family's Laue equivalents, as GSAS-II; on a magnetic line, each member of
  the family with its own factor); sample displacement and
  transparency, Debye–Scherrer absorption, and Suortti surface roughness
  (opt-in); crystallite size (isotropic, with uniaxial in the core only) and
  microstrain (isotropic,
  uniaxial, or generalized Stephens) — see [MICROSTRUCTURE.md](./MICROSTRUCTURE.md).
  A uniaxial width on a family whose members lie at different angles to the
  axis (a cubic phase) is drawn as the family's sub-families, each with its
  own width. Magnetic satellites take the texture, the hkl-dependent widths
  and the Lorentz setting of the nuclear peaks.
- A line of a phase without inversion that holds an absorbing nucleus
  (natural B, Cd, Sm, Eu, Gd) or, with X-rays at a laboratory line, any f″,
  is the mean of its Friedel pair: the two scatter differently.
- Multi-phase refinement and Le Bail extraction.
- A cell and space-group gate before refinement (agent tool
  `check_cell_symmetry`): a Le Bail fit refines the cell, then every leftover
  peak must index and every forbidden reflection must show no intensity.
  Forbidden reflections too close to an allowed one are reported as untestable.
  Named impurity phases are fitted too, each with its own expansion and width.
- A Validation view beyond R, wR and GoF. Powder: background-subtracted
  Rwp′/Rexp′, the Durbin–Watson d against Hill & Flack's Q_D, the normalized
  residual with its cumulative χ², χ² by d-shell, per-phase R_Bragg/R_F, the
  reflections carrying the most χ², and unindexed residual peaks. Overlapping
  intensity is shared across all phases, so an impurity peak on top of a
  main-phase reflection is not credited to the main phase. Single crystal:
  Fo² vs Fc², SHELXL's analysis of variance (K and GooF by intensity and by
  resolution), completeness, reflections per parameter, and an extinction
  check on the strong reflections.

**Not checked by the Validation view**
- Difference-Fourier residual density, the Flack parameter, and the
  Hirshfeld rigid-bond test (single crystal).
- Phase weight fractions (powder).
- The full correlation matrix: the engine reports only pairs above 0.95.
- The Bérar–Lelann esd correction for serially correlated residuals: the view
  flags the correlation (Durbin–Watson) but does not rescale the esds.

**Approximate**
- Axial asymmetry is modelled on the low-angle side (2θ < 90°) only.
  GSAS-II draws the tail above 90° too, mirrored to the high-angle side; near
  90° the tail is not small (at 89°, S/L 0.05, H/L 0.03, Γ 0.01°, it is 7.4 %
  of the peak height), so just above 90° the two programs differ by about
  that much. Its
  integration is accurate to 10⁻⁴ of the peak height while the tail is at
  most 256 FWHM long, S/L and H/L ≤ 0.2 and tan 2θ ≥ S/L + H/L (`docs/EQUATIONS.md`, axial
  divergence). With S/L or H/L exactly 0 (the other positive) the peak is
  the limit that small values approach, with its full tail and no jump; with
  both 0 it is symmetric. The fit report and the Agent's `refine` and
  `diagnose_fit` say in one line how many peaks drawn with the asymmetry on
  lie outside that domain, inside the fit window ("N peaks lie outside the
  accurate asymmetry domain"); a peak at 2θ ≥ 90° counts as outside. No peak
  is named.
- The asymmetry is on from the load when the instrument file gives S/L and
  H/L, at the file's values (GSAS-II's SH/L split evenly, with no floor: a
  file's 0.002 is used as 0.002). H/L follows S/L by a tie while the two
  start equal; a GSAS `.prm` whose S/L and H/L differ gives two rows, each at
  its file value. The data determine mostly their sum, so freeing both
  together correlates them strongly. The MCP server's `build_refinement`,
  `check_fit_range` and `simulate_pattern` follow the same rule from the
  instrument passed in, with `asymmetry` to switch it; `check_cell_symmetry`
  refines its own asymmetry in its Le Bail fit, whatever the file gives.
- The cell and space-group gate fits a simplified profile. At constant
  wavelength it is one pseudo-Voigt width with a refined Lorentzian fraction.
  On time-of-flight data it is a back-to-back exponential with four refined
  width terms (σ₁², σ₂², α, β₀), not the instrument's full resolution curve. An
  impurity's expansion is limited to ±3 %. The gate reads d ≥ 0.7 Å by default.
- A TOF peak is evaluated at the bin centre, not integrated over the bin; at
  short d, where a line is about one bin wide, that limits the accuracy.
- The "last resolved lines" a trim is suggested at are read from the model
  (each phase's lines at their calculated intensities and the profile's
  widths), not from the data's noise.
- A constant-wavelength pattern draws the nuclear lines just beyond the data
  whose peaks reach into them, but none past 2θ = 170° (the Bragg angle at the
  main wavelength), because the width formulas grow without limit near 180°.
  Data that end near or past 170° gain little or nothing: such a line's part
  inside them is missing. Two more lines past the data's short-d end are not
  drawn although their peaks reach in, as on time of flight: one below half the
  d of the last point (broad peaks on data that end at low angle: a cell of
  4.5 Å, data from 2° to 8°, pseudo-Voigt peaks 0.8° wide), and one whose peak
  reaches over others that do not (a broad line near 170°). The tick marks and the reflection tables list
  the data's own range only. Magnetic satellites, the Le Bail fit and the cell
  check still take their lines from the data's own range: one just beyond it
  whose tail reaches in is not drawn there. At k = 0, where a magnetic line
  falls on a nuclear one, a line just beyond the data is drawn with its
  nuclear part only.
- On constant-wavelength data that begin past about 2θ = 170°, a Kα₂ line
  inside them can be missing when its Kα₁ line lies before them (seen with Mo
  and Ag wavelengths and peaks 0.02° to 0.3° wide).
- F_obs of a pseudo-Voigt profile with a single peak width: the reflection
  table shares the observed intensity with Gaussian peaks, though the curve is
  drawn with the profile's Lorentzian fraction. Where lines overlap it can be
  far off (1.7 times in intensity on exact data, seen).
- A constant-wavelength fit's cell esd can be far too small when a line lies
  within about 0.02° of 2θ = 170°, or of an end of the data that lies past
  170°, on either side of it, inside the data too. The step the derivative is
  taken with (10⁻⁵ of the cell length) then takes the line into or out of the
  list, and the curve jumps. Seen: 3 to 130 times too small on data from 30°,
  and more on data from 171° to 175°. At the data's end this is as it was
  before the lines beyond it were drawn; an end below 170° no longer has it,
  except for the magnetic satellites, whose list stops there.
- NOMAD bank 4 at long time of flight: the bundled NOMAD 2023A instrument
  file's profile does not describe the bank past about 15000 µs. Its Si
  standard has no usable bank-4 line beyond 14785 µs, so the widths there are
  the file's extrapolation, and a line such as GaTa₄Se₈'s 4 4 0 at 16560 µs
  (d 1.834 Å) is broader than the file says. A fit window that includes it
  fits worse, and the sample's Lorentzian microstrain goes to its lower bound
  of 0: the NOMAD example gives wR 2.48 % over 3000–17067.65 µs, against
  2.21 % over 3000–16000 µs. GSAS-II v5.11.0 with the same file degrades the
  same way (wR 2.48 %, microstrain −74(108) with no bound), so the cause is
  the file, not the peak function. A sample-profile result there reads the
  file's extrapolation as much as the sample.

**Not yet**
- Spherical-harmonic texture; powder extinction; microabsorption (Brindley);
  flat-plate absorption.
- X-ray form factors beyond sin θ/λ = 2.0 Å⁻¹ (Waasmaier–Kirfel, THY-92):
  until then an X-ray list stops at d = 0.25 Å.
- High-angle axial asymmetry; the Ikeda–Carpenter moderator peak shape; TOF
  absorption and extinction.
- Sample size and Lorentzian microstrain rows for a FullProf session; FullProf's
  NPROF 10 (refused on reading); what Jana calculates from a resolution file.
- A session whose instrument gives no profile (a calibration alone) has no
  Lorentzian part and no size term on time of flight.
- A joint refinement of several banks: a multi-bank data file and a multi-bank
  instrument file are read one bank at a time, chosen on their cards. The
  instrument follows the data's bank (the Data card's chooser and a new data
  file). A data bank the instrument file lacks holds every fit until you load
  its file or take another bank's parameters as a starting point.
- Default instrument parameters for an instrument other than NOMAD, or for a
  NOMAD run cycle other than 2023A. The one default shipped is the facility's
  2023A calibration; it is not a calibration of your measurement, covers five
  of NOMAD's six banks, and is offered only when the data file's header names
  the instrument (`# Instrument: NOMAD`). A fit made with it is a first look.
- Manually placed background points, real-space (Debye) backgrounds, and
  automatic peak stripping.
- Catching a cell that is too large, or a space group with fewer absences than
  the crystal's: the gate cannot see either. Indexing an unknown cell.

## Disorder

**Supported**
- Atoms that share one site (mixed occupancy — for example several 3d cations
  on one wolframite A site) refine with a tied position and ADP, and on
  the powder and PDF pages their occupancies sum to exactly the site's total
  by a constraint: the last occupancy (in file order) follows the total minus
  the others. The total is 1 unless the user sets a vacancy (Occupancy group;
  `set_site_ties` `totals` for the Agent on the powder page, not yet on the PDF
  page). A last occupancy driven outside [0, 1] is warned of, never clamped.
  In a magnetic refinement their
  moments can be tied too. One diffraction pattern or G(r) sees a shared
  site's species only through their summed scattering: with three or more
  species free, most combinations are not determined, and the fit reports
  them as undetermined.

**Not yet**
- Split (positional) disorder; anti-site exchange between different sites;
  occupancy–ADP correlation beyond the single-site tie.

## Magnetic structures

**Supported**
- One propagation vector: k = 0, or a commensurate or incommensurate k ≠ 0,
  for constant-wavelength and TOF powder data and for single-crystal data.
- Moments refine as the symmetry-allowed modes of the chosen magnetic subgroup;
  a refinement cannot leave that space. Satellites sit at G ± k.
- The magnetic intensity shares the nuclear scale (GSAS-II convention), with
  the magnetic scattering length p = γ_n·r_e/2 = 2.695 fm/μ_B, so moment sizes
  are on a physical footing.
- When +k and −k are distinct (¼- and ⅓-type k, or incommensurate), each mode
  has a cosine and a sine amplitude, which describes sinusoidal, helical,
  cycloidal and elliptical modulations. One sine amplitude is held fixed,
  because the overall phase of the modulation cannot be observed. The moment in
  cell n is m(n) = M^cos·cos(2πk·n) + M^sin·sin(2πk·n), and the satellite
  structure factor uses ½(M^cos + i·M^sin).
- Symmetry tools: a search for k from magnetic-peak positions; the little group
  of k and its magnetic subgroups; independent sublattices where the little
  group splits an orbit; tied moments for ions sharing a site.
- Centred parent cells (A, B, C, I, F, hexagonal R) with k ≠ 0. A centring
  translation carries its phase e^{2πi k·t}: with phase −1 it is an
  anti-translation of the parent cell (MnO's type-II order from Fm-3m with
  k = ½½½), and with a complex phase k has two arms with cosine and sine
  amplitudes (k = (½,0,0) in a C cell). Single-arm satellites H ± k need H in
  the centred cell's reciprocal lattice.
- Refining k on powder data (two-arm k only): the components the little group
  of k leaves free become parameters, a component on the same symmetry line
  follows as a tie, and the step is capped at 0.005 r.l.u. per cycle. Checked
  against FullProf on DyMn₆Ge₆ (γ = 0.1648(7) vs 0.16509(43)). Single-crystal
  and magnetic-PDF refinements keep k fixed. A commensurate k (each component a
  fraction p/q with q ≤ 12) is held, never refined: its rows are not offered,
  and a fit refuses a k row it would move. A project saved with a k row off its
  model's fraction keeps its saved calculation and offers "Restore and hold".
  Not yet: a mixed k ((¼, 0, 0.2317)) refines per symmetry as before; holding
  its rational components is decided with the incommensurate stage.
- mCIF (BNS) import and export. Moment components are given along the
  normalized crystal axes. The older magCIF spellings Jana2006 writes
  (`_space_group_symop.magn_operation_xyz`, `_atom_site_moment_label`) read
  like the DDLm ones.
  A magnetic CIF of an incommensurate structure (any component of k
  incommensurate) is written in the parent cell with k in
  `_parent_propagation_vector` and the sine amplitudes only as comments, and
  MATERIA's own reader does not read k back (it loads such a file as k = 0),
  until incommensurate structures are supported.
- The powder intensity of a magnetic line is the powder average: |F_M⊥|²
  summed over every member of its family (both ±k satellites and every
  equivalent reflection, each projected perpendicular to its own Q). The
  members are the family's satellites of the model's arm in the parent's
  reciprocal lattice; the other members belong to other arms of the star of k,
  and the sum is the same for any population of the domains. Every
  orientation domain of a magnetic group gives one pattern (THY-58).
- Checks: the cosine/sine formalism reproduces a brute-force sum over the
  magnetic supercell, for primitive and for C-, I- and F-centred parents; the
  powder lines match a brute-force sum over every Q of the explicit magnetic
  supercell to 10⁻¹³, at k = 0, at MnO's L point and at a two-arm k, and every
  domain gives the same lines; a
  simple antiferromagnet at k = (0, 0, ½) is recovered end to end; MnO
  (Fm-3m, k = ½½½) gives the -3m little group, m(r) = m₀·(−1)^{x+y+z} and
  F-centred satellites; at k = 0 the moment sizes match GSAS-II; and |F_M|²
  matches GSAS-II reflection by reflection on the Mn₃Ga 350 K data.

- Refine moments on the powder page reaches the moments a fit of the scale,
  the background and the moments together would give, without such a fit. A
  nuclear-only fit takes the magnetic intensity it does not model into its
  background and scale, and one moments fit against those read 4.06 µB for a
  true 4.2 (10 esd low) on a synthetic MnWO₄ pattern calculated without the
  app's code. Refine moments now alternates: the moments with every nuclear
  row held, then the scale and the background with the moments held, until no
  moment moves by 0.1 of its esd (at most ten rounds), ending on a moments
  step. It reads 4.200 over 48 noise seeds at k = (½, 0, 0), and within 3 esd
  of the truth at k = 0. The
  esd of a moment refined alone includes the scale's and the background's
  uncertainty, and matches the scatter (0.98 over 1000 seeds; the moments-only
  esd was 10 to 29 % too small).

- Strong magnetic peaks on the nuclear lines (k = 0). The nuclear model alone
  takes up k = 0 magnetic intensity: on the simulated Mn₃Ga 30 K pattern
  (Example 3) the B's of a nuclear-only ADP stage came out 3–6× too large and
  the scale 50 % too large, at a "good" GoF of 2.1. The Agent's tools read the
  signature (a neutron pattern of magnetic ions with its misfits on nuclear
  reflections at large d, weighted by significance; `find_unexplained_peaks`'
  `k0Magnetic`): `magnetic_state` names the peaks to include in the k-search
  (they sit on nuclear lines, which the search leaves out by default),
  `diagnose_fit` puts the k = 0 check before its ADP and structure advice, and
  `refine` cautions while B's or positions are free against it with no magnetic
  model on the page. Held until the moments are in and then refined with them,
  the B's, positions, scale and moments land within 1.3σ of the simulated
  values. Lines that sit between the nuclear ones (k ≠ 0) are routed to the
  k-search by `diagnose_fit`'s unexplained-peak cause.

**Approximate**
- The ranking fits each group once, against the page's scale and background as
  they stand. After a nuclear-only fit a ranked moment reads low (1 to 3 % on
  the test patterns) and its wR high; Refine moments on the chosen group gives
  the settled values. The ★ did not depend on it: the same group in 23 of 24
  rankings of the synthetic patterns.
- The rounds re-refine the scale and the background only. A peak shape fitted
  before the magnetic peaks were modelled stays as it was: on the synthetic
  pattern a width 1 % too wide moved the two components of an in-plane moment
  by 0.3 esd each, and a one-component moment not at all. Refining the peak
  shape with the model shown, then the moments again, removes it (the
  Copilot's method does this as its last two steps).
- On a multi-phase page the rounds refine every phase's scale. That is not
  tested against a known answer.
- The single-crystal and magnetic-PDF moment fits are one fit with the nuclear
  model held, as before. Whether they need rounds has not been measured.
- The nuclear-only wR the magnetic step compares with is kept through Refine
  moments while the project is open, not in the project file: a reopened
  project shows the page's own value, which the re-refined scale and
  background make a little higher.
- Over MCP, `refine_moments` runs the same rounds. It starts from the values
  in the rows it is given and runs no moment search of its own
  (`refine_magnetic_powder` with `restarts` and only the moment rows free
  searches first), and it holds k: a k component passed free is not refined.
- Refine moments (page and MCP) kicks an amplitude the fit leaves at exactly 0
  to 0.1 µB and keeps it only when Hamilton's test at 5 % says the data
  require it (several such amplitudes one at a time, backward). The test
  assumes the model is right otherwise: on synthetic MnWO₄ with an error the
  fit does not model (Uiso, width, background shape, form factor), a truly
  zero component was kept in 3 of 40 fits, against 2 of 40 expected from a 5 %
  test. A held amplitude is not shown to be zero: the result gives the 95 %
  profile limit the data allow (up to about 1 µB for a 0.5 µB ferromagnetic
  component at k = 0 in those tests). A kept amplitude's sign is a domain
  choice. "Direction not determined" is read from the null directions of the
  moments step's covariance (and of the kicked fit, when that is not kept);
  a direction the data determine only weakly, without a null direction, is
  not caught. The single-crystal and magnetic-PDF moment fits do not kick.
- The k = 0 guard is advice, not a rule: the method's order (ADPs before the
  magnetic step) is the user's. It does not apply to k ≠ 0 satellites that
  overlap nuclear lines by accident in d, where a nuclear-first fit can still
  pull the positions toward the magnetic intensity on those lines.
- The magnetic form factor is spin-only ⟨j0⟩ everywhere: structure factors,
  the GPU kernel and magnetic PDF. The dipole correction with ⟨j2⟩, needed when
  the orbital moment matters (g ≠ 2), is not applied yet.
- A powder cannot tell apart two models that give one pattern, and some
  magnetic groups of one k do. On the synthetic Mn₃Ga page (P6₃/mmc,
  k = (0, 0, ½)) the truth, P_c-3m1 with 2.5 µB on every Mn, and P_c-6m2 with
  3.54 µB (√2 × 2.5) on half of them and none on the others, give the same
  pattern to 10⁻¹³. Both are maximal with one moment parameter. The ranking
  calls such an exact tie (wR and calculated pattern equal to 10⁻⁹)
  indistinguishable by powder, gives the ★ to the group with a moment on more
  of the chosen ions, and names the other with its moments; a near-tie keeps
  its wR order. The preference is a physical prior, not a measurement:
  choosing between the two needs more than the powder (single-crystal data,
  the physics of the ions).
- The k-search ranks candidates by peak positions, not intensities, and it
  proposes commensurate k only (denominators 2, 3, 4 and 6; in a cell with an
  angle off 90° the mixed-sign ones too, such as (¼ 0 −¼)). Type an
  incommensurate k in by hand. It predicts satellites out to the smallest d
  given, up to index ±24 along an axis, so on a cell over about 15 Å the
  satellites below d ≈ a/24 are not all predicted; that close, they crowd
  too densely to tell one k from another anyway.
- An incommensurate model exports as an mCIF of the parent cell, with the cosine
  amplitudes in the moment loop and the sine amplitudes as comments — not as a
  superspace mCIF. (A commensurate k ≠ 0 exports as the magnetic supercell in its
  own magnetic space group.)

**Not yet**
- Multi-k structures, and the star of k with its domains.
- Harmonics (3k, 5k — squared-up modulations) and (3+1)D superspace symmetry.
- Refining k on single-crystal or magnetic-PDF data, or a self-conjugate k
  (k = 0 or ½-type), which would change the modulation from one arm to two.
- Cosine/sine modes taken directly from an irrep; today they come from the
  magnetic subgroup.
- A size tie across different mode geometries when +k and −k are distinct. The
  optional equal-|M| tie then links only sublattices with the same mode
  geometry.

## Single crystal

**Supported**
- F² refinement from FullProf `.int` files and plain `h k l I σ` lists, with
  Laue-class merging (R_int, R_sigma), SHELX weights, secondary extinction
  (EXTI), R1/wR2/GooF and per-reflection outlier diagnostics
  ([SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md)).
- Commensurate magnetic structures: `_nuc` and `_mag` reflection files merged
  into the magnetic supercell and refined with one shared scale.
- The cell is fixed input, not a refined parameter — as in SHELXL.

**Approximate**
- SHELX WGHT weights are implemented, but nothing sets their a and b terms
  yet, so both the fit and the reported wR2 and GooF weight by σ only.
- A satellite within 0.001 of a whole index (an incommensurate k that small) is taken
  for the nuclear reflection.
- The other way round, an index written from a cell transformed with rounded
  coefficients is off by the rounding times the index: 33 × 0.3333 = 10.9989 is 0.0011
  from 11, and is read as a satellite, left out of a fit without a magnetic model. The
  page says how many satellites it leaves out: a count where the file should have
  none is the sign. Transform the file with exact coefficients.
- A single-crystal project from a file with indices that are not whole numbers, saved
  without a magnetic model and with the σ filter on, can open without a fit that was
  right: one saved before 2026-12-21 whose satellites were all outside its resolution
  range, or one saved since from nearly whole indices. The filter chose its
  reflections against the model the fit started from, which the project does not
  keep, so the fit's R factors cannot be worked out again.
- Merging the equivalents under a magnetic model asks a satellite for the group's
  absences too, and leaves some out: (0, 1.5, 0) in P 2₁.
- A single-crystal project saved merged, whose file has a batch without a number beside
  numbered ones, is opened with its fit only when the fit's R and wR, worked out again
  from its parameters on the page's reflections, are those it stored to 0.1 % of
  their value (a relative difference of 0.001: a stored R of 5.000 % is matched by
  4.995–5.005 %), and its R_exp shows no more observations than the page fits. The
  same holds for a project from a file with indices that are not whole numbers.
  A fit that was right can then be dropped, with a notice that says only what was found:
  - with the σ filter on, when the last Refine moved the filter's cut: the cut was
    chosen against the model that Refine started from, which the project does not keep;
  - when an earlier version kept the fit after a tie or an omission changed.
  A version before 2026-12-21 with the σ filter on is one such case too. A flag in the
  project file saying which version merged it would settle all of them; there is none.
- With the outlier filter on, refine until the number left out no longer changes.
  Even then, one reflection can replace another without changing the count.
- The FullProf `.int` k-vector header variant has not been checked in FullProf.
- A FullProf `.int`'s `cod` column (the number of the scale factor, FullProf manual)
  is kept with each reflection but not used: it gives no batch scale.
- A project saved before 2026-12-21 keeps its reflections as they were read then:
  the F of a `.int` with `Itypdata` 1 as if they were F², and the satellites of a
  file with a k list at the fundamentals' indices. Load such a file again.
  Real files use the supercell merge instead.

**Known issues**
- The page reads `.hkl` and `.fcf` files as whitespace-separated
  `h k l I σ` rows. In a SHELX HKLF 4 file, an intensity of 10000.00 or more
  fills its field and merges with the l index. In a `.fcf` file, F²(calc) is
  read as the intensity. Readers for both formats exist but are not wired into
  the page, so check the loaded reflections, or use `.int`.

**Not yet**
- A non-merohedral twin (HKLF 5) and more than one merohedral law at a time
  ([SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md)); iterative WGHT
  reweighting; completeness against the theoretical unique set.
- An absorption correction: the intensities are taken as corrected in data
  reduction ([SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md) §3).
- The supercell merge for an incommensurate or non-axis-diagonal k.

## Real-space PDF and magnetic PDF

**Supported**
- Neutron and X-ray G(r) fitting, single- or multi-phase, with element-pair
  partials, Qmax termination ripples and a spherical-particle envelope.
- Magnetic PDF, co-refined with the nuclear PDF, for single-phase neutron data
  and a commensurate k.
- Symmetry-mode (distortion) refinement with Γ modes, taken from the
  structure's own space group or from a parent structure.
- Reduced data: `.gr`, `.sq` and `.fq` (transformed to G(r) on load), and PDFgui
  `.fgr` fit files.

**Approximate**
- Fits use uniform weights, because G(r) point errors are strongly correlated
  (Toby & Billinge 2004). Rw is therefore a relative measure — a PDF Rw runs
  much higher than a Bragg wR for an equally good fit — and esds are optimistic.
- The X-ray pair weight is f(0) = Z, independent of Q, as in PDFfit2.
- δ1/δ2 and sratio/rcut are alternative correlated-motion models: free one
  family, not both (the UI warns).
- Qdamp and Qbroad are instrument constants: calibrate them on a standard, then
  hold them fixed.
- The peak shape differs from PDFfit2's (PDFgui, diffpy-CMI) in one
  convention. MATERIA gives each pair's Gaussian a factor 1/r_ij; PDFfit2
  divides the summed Gaussians by r, which leans each peak toward low r by
  about σ²/r_ij. The curves differ by about 1 % of the rms G(r), mostly at low
  r, and PDFfit2's refined cell comes out slightly larger (75 ppm, 3 esds, on
  the GaTa₄Se₈ demo). The Qmax termination also differs in algorithm, by a
  ripple of about 0.1 % of G(r). The PDFgui / diffpy-CMI bundle's README gives
  the details.

Conventions are pinned in
[`knowledge/total_scattering_pdf_conventions_knowledge.md`](../knowledge/total_scattering_pdf_conventions_knowledge.md).

**Not yet**
- Supercell children refine their displacive modes by parent irrep. Inside
  a block with several copies of one irrep on one site, the basis is
  MATERIA's own, so those modes' individual amplitudes can differ from
  ISODISTORT's; each irrep's total on each site agrees. A polar child's
  rigid translations are projected out of the modes of their irrep (they
  are a null direction of every fit); ISODISTORT keeps its per-site modes
  and fixes the origin instead.
- The decomposition (Import ▾ → Parent CIF, in the 3D Model view) allows
  12 % strain between the child's cell and the parent's, takes origins on a
  1/24 grid, and needs every parent atom of the child cell paired with a
  child atom within 1.2 Å. A child with vacancies falls back to the same-lattice pairing. The
  child's centring must be P, A, B, C, I, F or obverse R.
- Mode CIFs carry displacive modes only; a file's occupancy, magnetic,
  rotational and strain modes are listed as not read. Exported labels use
  MATERIA's generic irrep names in ISODISTORT's label shape, and a Wyckoff
  letter only where the built-in table has the group. A mode CIF loads only
  on a page whose structure is the file's parent or its child. Distortion-mode
  import stops and lists repeated atom labels because a coordinate formula
  could refer to more than one atom. Give each atom a unique label and update
  the matching coordinate formula labels (such as `Fe1_x`) and any mode
  references to those atoms before importing again.
- With a supercell bound that drops some arms of a star (2×1×1, say), an
  activation numbers the irreps from the chip's arm and a decomposition from
  the star's first arm, so one irrep can carry two numbers. With the default
  2×2×2 bound they agree.
- Riding hydrogens and distance restraints are not carried into a supercell
  child. The powder page has no Subgroups view and no Import ▾, so no
  parent-CIF route or mode-CIF loader: a supercell child reaches it as the CIF the PDF page
  exports. ADP, strain and occupancy symmetry modes.
- The Subgroups page's rows name a subgroup's primary irreps, or the fewest
  irreps coupled, from the group alone (every irrep of the bound, strain and
  occupancy ones included). When several sets of that size reach one
  subgroup (the R, M and X irreps of a cubic perovskite's a⁻b⁺a⁻ Pnma: eight
  pairs), the row shows one, chosen by the structure and symmetry (irreps its
  atoms carry, then the most symmetric members, then the fewest modes), and
  the detail lists the rest: which pair drives a real distortion is the
  physics', not the group's. Sets that differ by one irrep that the counts
  cannot tell apart (SrTiO₃'s M irrep 3 and 7) are written as one, "M irrep
  3 or 7"; telling them apart needs physics (which mode is soft). The
  coupled search stops at four irreps; no case tried needed more.
- Rows with the same name, cell and domains are merged; the first variant
  (reached by one irrep before coupled ones, then those that move atoms,
  then the lattice's order) is the row's tag and default Activate. Among
  SrTiO₃'s four a⁻b⁺a⁻-like Pnma classes that is the one by M irrep 3 or 7 +
  R irrep 7, not the tilts' R irrep 8: the tilt pair is the second variant.
- The list opens on the top index levels only (26 rows for SrTiO₃ in
  2×2×2). A low-symmetry subgroup such as SrTiO₃'s Pnma (index 24) is three
  **Show more** down, also with the R and M chips picked: **Find** ("Pnma",
  "62") is the short way. The cut is by index, not by physics: it does not
  know which subgroups are likely.
- "How you get here" shows the first 12 chains of a subgroup at most (the
  count says how many there are). The tree shows every child of an opened subgroup (P4/mmm of a
  cubic perovskite has 31 in 2×2×2).
- The larger cells are worked out in a background worker: about 6 s for a
  cubic perovskite or GaTa₄Se₈ in 2×2×2, about a minute for an F-centred
  cubic parent (Fm-3m, Fd-3m) there. The tree's larger cells wait for it.
- The activation's mode labels name a Γ irrep Γn, the short form of the
  generic "Γ irrep n of m" (the same n). Γn can read as a CDML label (Γ4⁻);
  it is not one.
- k-vector names (THY-73) are the CDML names Bilbao's KVEC uses, for the
  cubic, tetragonal-P, orthorhombic-P and hexagonal lattices and the
  rhombohedral T, L and F points. Triclinic, monoclinic, the centred
  orthorhombic and body-centred tetragonal lattices, the rhombohedral lines,
  CDML's extra lines of the lower classes (the trigonal "A" lines, F-43m's −Λ)
  and three lines where Bradley & Cracknell's label is not CDML's (fcc X–W,
  orthorhombic U–R and T–R) show coordinates instead of a name.
- Irrep labels are generic (the k-vector name, "irrep n of m"): no CDML labels
  such as X3⁺ ([ADR 0004](./adr/0004-generic-irrep-labels-in-the-app.md)). The
  number n is MATERIA's own order (dimension, reality, then the characters;
  irrepOrder.ts), the same on every runtime and browser, but not ISOTROPY's
  numbering, and, as any table's, it depends on the setting the operations are
  written in and on the arm of the star. A project saved before THY-64 keeps
  the labels it was saved with (text in its mode rows), which may number an
  irrep differently from the page now; Activate again to get the new labels.
  So does one saved before THY-73: its mode rows read "k = (0, 0, 1/2) irrep 2
  of 4" where the page now writes "Δ (0, 0, 1/2) irrep 2 of 4" or "A irrep 2 of
  3", and its 3D chips take the new names.
  Order-parameter directions are written in MATERIA's irrep basis and can
  differ from ISODISTORT's symbols for the same subgroup, for example (a,a)
  and (a,-a) where ISODISTORT writes (a,0) and (0,a). A few keep an
  irrational coefficient, as some in ISOTROPY's own tables do. An eight-fold
  image (I4₁/amd and Fd-3m at (0,0,½)) forces √2 − 1 in any orthonormal
  basis. A direction spread over three arms that a 3-fold permutes (the
  rhombohedral children at L; P3₁21 at R-3m's (0,½,0)) keeps √3/2-type
  coefficients in every basis MATERIA tries.
- Mode amplitudes: the refined parameter is still normalized over the
  conventional child cell. ISODISTORT's A_s and A_p are shown beside it. The
  parameter's unit changes after the agent validation freeze
  ([ADR 0003](./adr/0003-isodistort-as-the-single-convention-system.md)).
- Multi-dataset co-refinement (a temperature series, or joint X-ray + neutron).
- Magnetic PDF in the `refine_pdf_boxcar` and `sample_posterior` agent tools.
  The PDF page's Boxcar and Posterior views handle it.
- Data reduction from raw intensities: the workbench fits G(r) that another
  program has reduced.

**Known issues**
- A magnetic PDF with an incommensurate k, or a commensurate k whose
  denominator is above 12, is not rejected. The spin field is then built in the
  parent cell alone, so the magnetic G(r) is wrong.
- A PDF refinement of a Pnma child with many modes free can run away instead
  of converging. Free the leading modes first and the others a few at a time.
- A same-cell Activate saved before the symmetry-mode gauge fix (CHANGELOG,
  Unreleased) reopens with the mode set it was saved with. Where every site of the child allows a direction that one
  of the child's symmetry operations does not fix (an inversion or a mirror,
  for example), that set lacks up to 3 modes.
  Activate the row again for the full set.

## Input and output

**Supported: input**
- Structures: CIF and mCIF, read as CIF 1.1 tokens: text fields, comments, and
  loop rows that wrap or share a line. A loop whose values do not fill its rows
  is an error.
- When atoms in a CIF, mCIF or SHELX file share a name, the first keeps it and
  the page lists the new names for the others (up to six, then a count). For
  each tensor, species or moment loop, rows with that name match the atoms in
  file order when the counts agree.
  - With fewer tensor rows, MATERIA considers sites marked anisotropic and
    sites whose displacement type is unknown. If the number of rows matches
    the number of eligible sites, they pair in file order. One tensor goes
    to the only eligible site regardless of atom order.
  - For a repeated label with at least one eligible site, import also
    stops if a table has more tensor rows than eligible sites but fewer
    rows than atoms with that label. For example, two tensors cannot be
    assigned to the only anisotropic site among three atoms named Fe1.
    Check the displacement types and tensor rows, then give each atom
    a unique label and use that label on its matching tensor row.
  - Explicitly anisotropic sites can share one tensor if no site with that
    label has an unknown displacement type. Otherwise, if there are too few
    tensor rows for the eligible sites, import stops and names the affected
    labels. Give each site a unique label and use it on its tensor row.
  - If separate U and B tables supply different complete, nonzero tensors
    for the same site, the U values take precedence in either table order.
    If sites with the same label need different values, give them unique
    labels and update their tensor rows.
  - With fewer MATERIA species rows than sites, each row must identify one
    distinct compatible site. An exact type symbol includes the charge.
    If the saved symbol is absent, unknown or has no exact match, the
    species alone must identify one compatible site. MATERIA does not
    infer a match by eliminating sites claimed by other rows. Unresolved
    groups keep the first atom's label. Equal counts pair in file order.
    Use unique labels to avoid losing or misplacing an isotope.
  - For files with distortion modes, ordinary CIF and mCIF imports keep
    repeated names without a notice. Before importing modes, make both
    the atom labels and coordinate formula labels unique and update the
    matching mode references.
- Powder patterns: two- or three-column text (x y [σ]), the GSAS-II CSV export,
  ILL powder files, and GSAS standard histograms (`.gsa`, `.gss`, `.fxye`).
- Columns of text (powder x y [σ], a reduced PDF, a plain h k l I [σ] list) may
  be separated by spaces, tabs, semicolons or commas. A **decimal comma** is
  read only where the file shows it without doubt: semicolons or tabs between
  the columns, or spaces if every number has a comma (the indices of an h k l
  list need none). So `10,02;1234;35` is read and `10,02 1234 35` is refused, as
  is every file that can be read two ways; the message names the line. So is
  `10,5` or `1,234` in every row, two columns of whole numbers or one of decimal
  commas: a space after the comma, or another separator, says that there are two.
  A comma that groups three digits (`1,234.0`) is read as a thousands separator
  only in a file with decimal points whose columns are separated by semicolons
  or tabs.
- A row with a field empty, missing or not a number is left out, and the page
  and MCP say how many and in which lines. So is a row without σ in a file
  whose other rows give one, and a row with another number of columns than the
  table; more than one such row in ten and the file is refused. An empty field
  is one between two separators, at the start of a line too. A column that is
  empty in every row is layout and is ignored (a tab before each line, two tabs
  that line up the columns), so an intensity column with no value in any row
  cannot be told from it: `10.02`, two tabs, `35` in every row is x and y = 35.
  Two tabs in some rows only are a missing value, and those rows are left out.
  Lines of words below the last row are a footer.
- In a time-of-flight file one short row costs two points, its own and the one
  before it: the first column is a bin's edge, and without it the bin before has
  no upper edge. A row that lacks only its intensity costs one.
- What no reader can tell: `9,50,535,231,25` in every row is five whole
  numbers, or 9.50, 535.231 and 25. Such a file is refused as soon as one of its
  numbers shows it ("10,02"), and otherwise read as more columns than it has. A
  space as thousands separator (`9.50 21 812.225`) separates columns, as any
  space does. Check the first points of such a file.
- Instrument files: GSAS-II `.instprm`, classic GSAS `.prm`, and FullProf `.irf`
  (including the `INSTRM=6` variant). Every value must be a plain, finite number:
  a Fortran D exponent (`1D+0`) or a unit after the number is refused, and named.
- Single-crystal and PDF files: see their sections above.

**Supported: output**
- The whole session as a `.materia.json` project
  ([PROJECT_FORMAT.md](./PROJECT_FORMAT.md)), with its step history. Between
  saves, the browser keeps the last session.
- Isotopes and oxidation states in the exports. Beside neutron data a CIF or
  mCIF names deuterium `D` and a charge in the type symbol (`Fe3+`); CIF has no
  item for another isotope, so ⁷Li is `Li` there, with its scattering length in
  `_atom_type_scat_length_neutron` where the type holds one species. Beside
  X-ray data every type symbol is the neutral element, `H` for deuterium: the
  form factors of a fit are of neutral atoms, and `Fe3+` would make GSAS-II
  take the ion's. What the symbols leave out is in MATERIA's own
  `_materia_site_species`, which MATERIA reads back and another program does not;
  the type symbol always decides the element and the charge, that item adds an
  isotope of the same element, and a load says where the two disagree. (In a
  file whose symbols MATERIA wrote neutral, which has the line
  `_materia_species_symbols_neutral yes`, the item has the charge.) The GSAS-II bundle sets the
  isotope in `build_gpx.py`: GSAS-II holds one for each atom type of a phase,
  lacks many heavier ones, and takes the length from its own table (⁶Li 2.27 fm
  where the fit has 2.0), which a project cannot change. That is accepted, and the
  script prints where the two differ by more than 1 %. The FullProf bundle gives the fit's length of each isotope,
  the real part alone, and no charge. A charge that is not a whole number is
  written nowhere. The page, the README and MCP say what was left out.
- Refined CIF with esds, and mCIF. For a commensurate k ≠ 0 the mCIF is the
  magnetic supercell in its own magnetic space group.
- An HTML refinement report (Export ▾ → Report).
- A FullProf + GSAS-II cross-check bundle of the refined structure: a CW or
  TOF `.pcr`, plus your original data and instrument files, unchanged. The
  agent tools write it too (`export_bundle`).
- A PDFgui / diffpy-CMI cross-check bundle of a PDF fit (Export ▾ on the PDF
  page). It holds every phase as a PDFfit `.stru` (the whole cell) and a CIF,
  the G(r), and a PDFfit2 script that refines exactly the free parameters,
  with every atom tied through its symmetry operation, and compares the two
  results. A script has PDFgui write its `.ddp`, and the README gives the
  conventions. The agent tools do not write it.

**Approximate**
- The `.pcr` starts scale, background and the constant-wavelength peak shape
  from seeds, not from the refined values (TOF peak shapes are carried).
- GSAS histograms: banks in FXYE/FXY format with SLOG/RALF (TOF) or CONST (CW)
  binning are checked against real POWGEN files. STD/ESD fixed-column packing
  follows GSAS-II's reader and is covered by synthetic tests only.
- Time-of-flight abscissae are read as GSAS-II reads them (bin edges to bin
  centres, the last row dropped; a `.gsa` file's Y ÷ the bin's width), checked
  against GSAS-II's own import of synthetic files and of the NOMAD example. A
  TOF bank without explicit abscissae (STD/ESD) is read as before, with SLOG
  channel centres: GSAS-II builds such a bank's abscissae as start + step·j,
  which is not SLOG binning. GSAS-II gives a negative-width bin (values out of
  order) a negative intensity; MATERIA drops it. A file written from a GSAS-II
  project's own arrays holds bin centres and divided intensities already; read
  as GSAS-II reads it, it moves half a bin again and its Y and σ are divided by
  the bin width a second time (as in GSAS-II). A `CONST` bank used as TOF (its
  unit set by hand) is read as written; GSAS-II reads any histogram with a TOF
  instrument as bin edges.
- A TOF pattern exported to `.xye` is written as bin edges whose midpoints are
  the points. Where the pattern has a gap (channels without counts left out),
  the edges around it go up and down: GSAS-II and MATERIA still read every
  point at its own abscissa, but another program reading the first column as
  edges does not.
- A `CONST` bank is read as constant wavelength. A rare constant-step TOF
  `CONST` bank needs its unit set by hand.
- Mantid `XYDATA` exports (`SaveFocusedXYE`, POWGEN `.dat`) are read as plain
  x y σ columns, the TOF unit taken from their `#` header, the TOF values as
  bin edges (as GSAS-II reads an xye file; Y is not divided). A row with
  Y < 0 and an esd above 0 keeps its esd here, where GSAS-II gives it no
  weight; a row with Y = 0 is fitted in raw counts, with weight 1 where its esd
  is 0, and left out in other data ("Low counts" above); one with esd 0
  and Y > 0 gets weight 1 here, √Y as its esd in GSAS-II. Their abscissa is
  the focused TOF (difC·d), and the file carries no calibration: load the
  frame's `.instprm` with it. Checked on one real POWGEN file (local data).

**Not yet**
- CIF: DDLm-style dotted names for the cell and atom sites
  (`_cell.length_a`), and the esds of input values (they are dropped).
- `.pcr` export for single-crystal and multi-phase refinements.
- Bond-length and angle tables in the report.
- Saving and opening projects through the agent tools.
- Saving posterior samples or the magnetic page's k-search exploration in a
  project. The applied magnetic model is saved; the exploration is re-run.

## Agent evals

**Known issues**
- The live eval harness cannot time out a long moment fit. The fit runs on the
  CPU without a break, so the per-run timeout fires only once it returns, and
  one slow run can hold the whole eval past its cap. The scripted replays in CI
  are not affected.

## Non-goals

- Matching every feature of established crystallographic refinement suites.
- Automating expert crystallographic judgment.
- Serving as the sole basis for published structural or magnetic results.
