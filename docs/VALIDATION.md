# Validation

Validation is mandatory. This page records the evidence: what is tested, and
what is checked against external tools. Every correctness claim must trace to a
test or a comparison recorded here. What is only approximate is listed in
[LIMITATIONS.md](./LIMITATIONS.md).

## Principles

1. Every scientific function in `src/core` has unit tests.
2. Key calculators have **golden-value** tests: a known input gives a recorded
   output, and the test fails if the number changes, so nothing drifts silently.
3. Selected end-to-end examples are compared with established tools where
   feasible: GSAS-II, FullProf, PDFfit2, diffpy.mpdf and WinGX. Agreement and
   tolerances are recorded below.
4. The docs state plainly which features are *validated* and which are
   *approximate*.

> GSAS-II is the primary external reference for the golden-value and benchmark
> tests below: Toby & Von Dreele (2013), *J. Appl. Cryst.* **46**, 544
> ([10.1107/S0021889813003531](https://doi.org/10.1107/S0021889813003531)). We
> reimplement independently and copy no code, but its outputs are our
> correctness gate and must be cited. The full bibliography is in
> [`REFERENCES.md`](./REFERENCES.md).

## Test matrix

Run `npm test` for the current counts. Tests that read the git-ignored `data/`
folder skip when it is absent (CI, fresh clones).

| Area | Test kind | Status |
| --- | --- | --- |
| ProjectFile round-trip, per-technique validation (foreign-data refusal, id integrity), v1→v2 migration, readable serializer | unit | ✅ `core/project/project.test.ts`, `core/project/serialize.test.ts`, `app/projectIo.test.ts` |
| CIF parsing (cell, symmetry, sites) | unit + golden | ✅ `parsers/cif.test.ts` |
| Powder/reflection numeric parsing (esd) | unit | ✅ `parsers/cif.test.ts` |
| Reciprocal metric tensor / volume | golden (GSAS) | ✅ `core/crystal/unitCell.test.ts` |
| d-spacing / \|Q\| consistency | unit | ✅ `core/crystal/unitCell.test.ts` |
| Symmetry-op parsing & application | unit | ✅ `core/crystal/symmetry.test.ts` |
| Site multiplicity | golden (GSAS) | ✅ `core/crystal/symmetry.test.ts` |
| Systematic absences | unit | ✅ `core/crystal/symmetry.test.ts` |
| Neutron b / X-ray f / magnetic j0 | golden (GSAS) | ✅ `core/scattering/scattering.test.ts` |
| Nuclear structure factor `F_N` | analytic golden | ✅ `core/diffraction/structureFactor.test.ts` |
| Reflection generation + multiplicity | golden | ✅ `core/diffraction/reflections.test.ts` |
| Residual & agreement factors | unit | ✅ (via engine tests) |
| Optimizer behavior (LM convergence) | unit | ✅ `core/refinement/engine.test.ts` |
| Constraint tie parsing/resolution | unit | ✅ `core/refinement/engine.test.ts` |
| Linear algebra (solve/invert) | unit | ✅ `core/math/linalg.test.ts` |
| Magnetic perpendicular-moment projection | unit | ✅ `core/magnetic/magnetic.test.ts` |
| Q / moment frame conversion | unit | ✅ `core/magnetic/magnetic.test.ts` |
| Single-crystal + powder workflow refinement | integration (GSAS structure) | ✅ `core/workflow/workflow.test.ts` |
| Magnetic CIF (mCIF) parsing + BNS ops | golden (GSAS) | ✅ `parsers/magneticCif.test.ts` |
| Magnetic moment magnitudes | golden (GSAS `.lst`) | ✅ `parsers/magneticCif.test.ts` |
| GSAS reflection-list (Fo²/Fc²) parsing | golden | ✅ `parsers/magneticCif.test.ts` |
| GSAS `.gsa` powder histogram (BANK/SLOG/FXYE) | unit + real POWGEN files | ✅ `parsers/gsasHistogram.test.ts` |
| FullProf `.int` single-crystal reflections (fixed-width) | unit | ✅ `parsers/fullprofInt.test.ts` |
| FullProf `.irf` + `INSTRM=6` (D2B/3T2/G4.2) instrument files | unit | ✅ `parsers/fullprofInstrm6.test.ts` |
| Classic GSAS `.prm` (INS/ICONS/PRCF, CW + TOF) instrument files | unit | ✅ `parsers/instrument.test.ts` |
| Classic GSAS TOF `.prm`: every key GSAS-II v5.11.0 reads (functions 1, 3, 4, 5 and a tabulated 3, both PRCF layouts, three banks; function 2 read, not used under a PRCF1 header and GSAS-II's three terms with its warning under the older one; a `#` anywhere in a line; a file with no final newline) to 1e-12; the same pattern as GSAS-II's own `.instprm` of the file, bit for bit; GSAS-II's reflection table and pattern; the bundle's `.instprm` key for key | GSAS-II oracle | ✅ `parsers/instrumentPrm.test.ts`, `parsers/instrumentPrmLoadIprms.test.ts`, `core/workflow/gsasPrmProfile.test.ts`, `agent/gsasPrmAgent.test.ts` |
| GSAS-II `.instprm`, FullProf `.irf`, constant-wavelength GSAS `.prm`: a value that is not a plain, finite number (a Fortran D exponent, `1e309`, text) is refused and named; every field the page takes, in five files worked out by hand, replaced by nine unreadable texts, the whole bank compared | unit | ✅ `parsers/instrumentMalformed.test.ts` |
| Classic GSAS TOF `.prm` with a record that is incomplete or holds a value that is not a plain number (ICONS, the PRCF rows of functions 1, 3, 4 and 5 cut before each term in turn, BNKPAR, FPATH1, DETAZM, a Fortran D exponent): nothing that is not a finite number leaves the reader, no value is completed with 0, the bank or its profile is named as not read on the card, in `parse_instrument`, `get_state` and the report | unit | ✅ `parsers/instrumentPrmMalformed.test.ts`, `agent/gsasPrmMalformedAgent.test.ts` |
| Classic GSAS TOF `.prm`: a project saved from a record now refused reopens unchanged and holds every fit, with the reason on the card, in `get_state` and the report; projects from the well-formed fixtures reopen as saved; data on a bank the file could not read hold Refine until a starting point is chosen; a bank number with a leading zero; a flight path that does not add up; no NaN or Infinity in a GSAS-II or FullProf bundle, checked where each number is written (a phase or a bundle called "NaN" exports); held instrument values refused by the bundle itself, for the page and for MCP's `export_bundle` alike | unit | ✅ `app/savedInstrument.test.ts`, `core/export/bundleGate.test.ts`, `parsers/instrumentPrmMalformed.test.ts` |
| TOF widths of an instrument file's profile that overflow, or are too large for the peak function: no peak, named, and a finite calculated pattern | unit | ✅ `core/workflow/tofWidthFinite.test.ts` |
| ILL powder / numor + format auto-detection | unit | ✅ `parsers/illPowder.test.ts`, `parsers/detectFormat.test.ts` |
| Magnetic single-crystal workflow + moment refinement | integration (GSAS structure) | ✅ `core/workflow/magneticWorkflow.test.ts` |
| Magnetic candidate generation (k=0 index-2 subgroups) | golden (P2₁/m → P2₁'/m') | ✅ `core/magnetic/magneticGroups.test.ts` |
| Magnetic groups of the lattice at k = 0 and zone-boundary k (15 single-arm cases: P2/c, Pnma, P4₂/mnm, P4/mmm, Immm, P6/mmm, P6₃/mmc, Fm-3m, P2₁/m): every candidate a group, every conjugacy class and domain count the oracle's, none missing, each class's BNS number and type, the allowed moments on every split orbit | oracle (independent construction + spglib 2.8, `scripts/magnetic-groups/oracle.py`; committed fixture, rebuilt by the opt-in `magnetic-oracle.yml` workflow) | ✅ `core/magnetic/magneticGroupsOracle.test.ts` |
| Allowed moment directions per site | golden (a–c plane) | ✅ `core/magnetic/magneticGroups.test.ts` |
| Candidate ranking puts the true group first (`rank_magnetic_groups`, pattern simulated from the 30 K Mn₃Ga structure) and, with restarts, recovers its moments | integration (truth known) | ✅ `agent/rankRestarts.test.ts` |
| k-search recovers k=(½,0,0) (a monoclinic P2/c cell, synthetic) | unit | ✅ `core/magnetic/kSearch.test.ts` |
| k-search recovers the known k from **real** neutron data (the local magnetic TOF dataset) | integration (real POWGEN) | ✅ `core/workflow/realLocalMagnetic.test.ts` |
| Antiferromagnetic \|F_M\|² ≠ 0 (magnetic-op orbit expansion, k≠0) | golden (Mn₃Ga 6h) | ✅ `core/magnetic/afmStructureFactor.test.ts` |
| Abelian little-group irreps + Γ_mag decomposition + mode projection | golden (P1/C2/Ci/D2/C4) | ✅ `core/magnetic/irreps.test.ts` |
| Representation analysis on the subgroup engine at any commensurate k (17 cases, non-abelian little co-groups at k ≠ 0 included): integral multiplicities that account for Γ_mag; every isotropy subgroup of every irrep and order-parameter direction a candidate group of the magnetic-space-group route, named with the BNS number and type spglib gives it | oracle (the THY-37 fixture, spglib 2.8) | ✅ `core/magnetic/representationAnalysis.test.ts` |
| The engine keeps the abelian route's answers where it applied (15 cases): the same irreps by character, multiplicities, reference-site modes and isotropy subgroups; its two wrong answers (projective cases) listed | regression | ✅ `core/magnetic/representationAnalysisLegacy.test.ts` |
| Generic irrep labels stand for ISOTROPY's Miller–Love (CDML) irreps one to one, by character (16 parent/k cases, P6₃/mmc A and P4₂/mnm Z included) | oracle (ISOTROPY 9.6.1, opt-in `isotropy-oracle.yml`; nothing it prints is committed) |
| k-vector names (THY-73) are ISOTROPY's (CDML's) for every k-vector ISOTROPY lists in all 230 space-group types, or absent: 2279 agree, 0 disagree | oracle (ISOTROPY 9.6.1, opt-in `isotropy-oracle.yml`, the label step; a check, not a source) | ✅ `core/crystal/irreps/irrepLabelOracle.test.ts` |
| The irreps each subgroup of a supercell bound activates (the PDF Subgroups page's By subgroup rows): every primary irrep's isotropy subgroup in its class and every fitting By-irrep child a class naming it, each again by the inverse query, every coupled set's joint isotropy subgroup the class (SrTiO₃ 2×2×2, GaTa₄Se₈ 1×1×2 and 2×2×2); SrTiO₃'s tilt classes from geometric tilts; Bilbao's Landau-type counts, Pnma (a, b, 2c) 6 and Fm-3m (½a−½b, ½a+½b, 2c) 31 | cross-check (two routes in the engine) + golden (geometric tilts) + published (Bilbao SUBGROUPS tutorial) | ✅ `core/crystal/irreps/subgroupIrreps.test.ts`, `app/ui/subgroupPicker.test.ts`; the rows the page's worker sends equal the main-thread listing, row for row (SrTiO₃ 2×2×2, GaTa₄Se₈ 1×1×2): `app/ui/supercellListing.test.ts` |
| The subgroup engine's names (THY-80 A3): every class of a supercell bound, named in ITA standard setting with its child basis (P_H, p_H), identified again from a structure with exactly its symmetry: the same number, H-M symbol (the five e-glide groups in their pre-2002 form) and Hall symbol, and (P_H, p_H) carries its operations onto the standard setting exactly; 678 classes in `npm test`, 14 273 opt-in (12 parents, 1×1×1, 1×1×2, 2×2×2, P6₃/mmc √3×√3×1), 0 mismatches | oracle (moyo 0.22.2, `@spglib/moyo-wasm`, a dev dependency; tier 2 with `MATERIA_SUBGROUP_TIER2=1`) | ✅ `testSupport/irrepsValidation/subgroupNaming.moyo.test.ts`, `subgroupNaming.moyo.tier2.test.ts` |
| The displacive mode basis's dimension (THY-80 B2): for every class of a supercell bound, with the parent's atoms on Wyckoff positions, `supercellModeBasis` has as many modes as the child's Wyckoff positions have free coordinates (moyo splits the parent's orbits; free coordinates from the stabiliser and from the site-symmetry symbol), each irrep m_Γ·n_Γ of them (character formula), orthonormal and fixed by H; `irrepModeSet` (polar gauge) that minus H's polar directions, irrep by irrep; 646 classes in `npm test`, 12 858 opt-in (12 parents, 1×1×1, 1×1×2, 2×2×2, P6₃/mmc √3×√3×1; Fm-3m and Fd-3m 2×2×2 partly, by time), 0 mismatches | oracle (moyo 0.22.2, `@spglib/moyo-wasm`) + character formula; tier 2 with `MATERIA_SUBGROUP_TIER2=1` | ✅ `testSupport/irrepsValidation/modeBasisDimension.test.ts`, `modeBasisDimension.tier2.test.ts` |
| `review_symmetry` on the subgroup engine: standard names with their setting (I4₁/amd's Imma, R-3c's R-3, Cmcm's two Pnma classes), a line allowed through any member of its family | golden | ✅ `core/diagnostics/symmetryReview.test.ts` |
| Mode amplitudes recovered from a model's moments (open-on-model, demo seeding) | round trip + the 30 K mCIF | ✅ `core/magnetic/amplitudeFit.test.ts` |
| Strong k = 0 magnetic peaks on the nuclear lines (simulated Mn₃Ga 30 K, truth known): the nuclear-only ADP stage biases every B > 3σ at a good GoF; the Agent is routed to the magnetic step (k = 0 peaks to include, `diagnose_fit` and `refine` cautions); the guarded path (B's and positions held until the moments are in) puts all 16 parameters within 3σ of the truth, RMS z ≤ 1.5 | benchmark (synthetic, in-app Agent) | ✅ `core/workflow/k0MagneticBias.test.ts`, `agent/strongMagneticPeaks.test.ts` |
| Magnetic **benchmark** on the local magnetic TOF dataset (its ordered bank-3 POWGEN pattern, Mantid XYDATA, with its bank's calibration): k from the nuclear residual alone, the ★ group maximal, \|M\| within the spin-only bound, the magnetic lines fitted by the magnetic refinement (the moments alone, the staged nuclear model held). Checked against the magnetic content of the owner's own refinement of that pattern (a Jana mCIF, read at runtime): the same k, the same magnetic group operation by operation in the doubled cell, the moment's axis and \|M\| within 2σ combined, with the reference's ⟨j0⟩ ions and the app's refined metric. No trusted cell exists at that temperature: the cell is compared only with the paramagnetic CIF within thermal-contraction bounds. Criteria the app does not meet yet are kept as `it.fails` | data-gated (git-ignored data/) | ✅ `core/workflow/realLocalMagneticBenchmark.test.ts` |
| Local magnetic demo — its group is a maximal lattice candidate; the session reopens on the solve's last step, the magnetic refinement (the moments free, every nuclear row held at the nuclear stage's values), at the solved wR, and a refine from it moves nothing | data-gated (git-ignored data/) | ✅ `examples/localMagneticDemo.test.ts`; provenance `examples/localMagneticDemoSolve.test.ts` (LOCAL_MAGNETIC_SOLVE=1) |
| TOF ↔ d conversion (POWGEN calibration) | golden (GSAS `.lst`) | ✅ `core/diffraction/instrument.test.ts` |
| Instrument-file parsing | unit | ✅ `core/diffraction/instrument.test.ts` |
| Anisotropic ADP (reduces to isotropic) | unit | ✅ `core/diffraction/features.test.ts` |
| March-Dollase preferred orientation | unit | ✅ `core/diffraction/features.test.ts` |
| Multi-phase powder (2-phase recovery) | integration | ✅ `core/workflow/multiPhase.test.ts` |
| Le Bail extraction (pattern reconstruction; an isolated peak gets its net area in one cycle) | integration | ✅ `core/workflow/leBail.test.ts` |
| Le Bail TOF peak widths (α, β₀, σ₂²) recovered from an engine-simulated TOF pattern | self-consistent | ✅ `core/workflow/leBailPrefit.test.ts` |
| TOF peak with a Lorentzian width (back-to-back exponentials ⊗ pseudo-Voigt): Im[eᶻE₁(z)] to 2 × 10⁻¹³ and the peak to 3 × 10⁻⁷ of 40-digit values in both programs' forms; GSAS-II's compiled routine within 0.5 % of the peak height at 3264 points; unit area; the first moment each form implies; γ → 0 joins the Gaussian form, which is bit for bit what it was | reference (mpmath) + GSAS-II routine | ✅ `core/diffraction/tofLorentz.test.ts` |
| A GSAS-II TOF instrument file's profile, known truth: silicon simulated by GSAS-II itself and by an independent Python reference on a synthetic three-bank file, d 0.62 to 3.30 Å, the truths' reflection lists reaching to d 0.40 Å so that the lines below a pattern's first point are in it. Every reflection's position, α, β, σ², γ equal GSAS-II's reflection table (10⁻⁹); intensities GSAS-II's up to one constant (10⁻⁵); noise-free patterns reproduced (wR 0.002 to 0.06 %); with counting noise the cell, B and scale within 3 esd, goodness of fit 0.98 to 1.01 | known truth (GSAS-II, independent reference) | ✅ `core/workflow/tofKnownTruth.test.ts` |
| A FullProf `.irf`'s profile (not yet checked against a FullProf run): the page's peak equals a double-precision transcription of FullProf's documented NPROF 9 function to 10⁻⁷ and 40-digit values at 110 208 points; silicon simulated by the independent reference on two synthetic `.irf` files is reproduced (noise-free wR 0.009 and 0.007 %; with noise, cell, B and scale within 2 esd) | reference only | ✅ `core/workflow/tofKnownTruth.test.ts`, `scripts/tof-profile/grid_check.py` |
| A pattern of Lorentzian TOF peaks from kept unit profiles is bit for bit the pattern summed directly | unit | ✅ `core/diffraction/tofLorentz.test.ts` |
| A GSAS-II TOF file on the page: rows, limits, held by every stage; σ₁² and the Gaussian microstrain never free together; reflections left out where the file gives no width, the step rejected; analytic columns against finite differences; the GSAS-II bundle (the session's bank, sig-1, X, Y, Z, Mustrain and Size) | integration | ✅ `core/workflow/tofFileProfile.test.ts` |
| Cell / space-group gate: a wrong centring or lattice is caught at constant wavelength and on TOF; on real Mn₃Ga POWGEN 600 K data the only leftover lines are MnO's, and the gate passes once MnO is named | synthetic + integration (committed data) | ✅ `mcp/cellSymmetry.test.ts` |
| Magnetic powder (separable components + refine) | integration | ✅ `core/workflow/magneticPowder.test.ts` |
| k≠0 Fourier structure factor (SDW/helix) + amplitude recovery | unit + self-consistent | ✅ `core/magnetic/fourierMoment.test.ts` |
| Two-arm (incommensurate-type) modulation: k-formalism ≡ brute-force real-space supercell sum — k = ¼ (both θ), ⅓ (P3₁ screw), 3/10, self-conjugate ½; ½ two-arm factor; −k conjugation; gauge invariance; symmetry-forced K-point helix | **convention-free oracle** | ✅ `core/magnetic/fourierModulation.test.ts` |
| Satellite Laue-family multiplicities (self-conjugate k listed once; off-axis star expanded) vs brute-force position count | unit | ✅ `core/magnetic/fourierModulation.test.ts` |
| Single-crystal nuclear + magnetic fit: the intensities against a calculation written in the test (positions, B's, occupancies, extinction, batches, a twin) to 10⁻⁹; with zero moments the nuclear-only problem bit for bit; the moments at nuclear scales 1 to 100; ten noise seeds from displaced atoms, rms pull 1.01 | **independent known truth** | ✅ `core/workflow/magneticSingleCrystal.test.ts`, `app/singleCrystalMoments.test.ts` |
| The supercell panel's fit: the intensities of a trigonal and a monoclinic crystal with a modulated moment, worked out in the base cell with no code of the engine (anisotropic ADPs, extinction, a twin, batches), to 10⁻⁹ of the strongest; every extinction model and the weights against the base cell's fit; the moment recovered with each term on, and over 40 noise seeds | **independent known truth** | ✅ `core/workflow/magneticSupercellFit.test.ts`, `app/supercellMoments.test.ts` |
| Powder average of a magnetic line (THY-58): \|F_M⊥\|² summed over every member of the family. Every orientation domain of a group gives the same lines (Mn₃Ga P_c-3m1 at (0, 0, ½), an orthorhombic group at k = 0, MnO's C_c2/c at L over 48 orientations and four arms, a two-arm k = (⅕, 0, 0); worst 4·10⁻¹⁴); a brute-force sum over every Q of the explicit magnetic supercell matches line by line (worst 1.2·10⁻¹³); a cubic ferromagnet gives the powder factor ⅔; the mPDF is domain-independent; the two P_c-3m1 domains fit the synthetic Mn₃Ga page alike | **convention-free oracle** + domains | ✅ `core/magnetic/powderAverage.test.ts`, `app/magneticStep.test.ts` |
| The moments fit against a known truth the app's code did not make: a constant-wavelength pattern of MnWO₄ with a synthetic magnetic order, from a generator that imports nothing from `src/core` (its own metric, structure factors, Mn²⁺ ⟨j0⟩, perpendicular projection and powder sum; four hand calculations pin it). After a nuclear-only fit, Refine moments (rounds with the scale and the background) reads 4.2001 µ_B for 4.2 over 48 noise seeds, each within 3.5 esd, and equals a joint fit of the three in moment and esd; scatter / esd 0.88 (48 seeds), 0.98 (1000 seeds, opt-in run). One fit, as before, read 4.06 (10 esd low). Two moment rows, a k = 0 antiferromagnet and ferromagnet, Cancel, the cap and the rows handed to the page are covered; so is the Copilot's order (the moments after the final instrument pass equal a joint fit with the peak width to 0.01 esd) | **independent known truth** | ✅ `app/momentSequenceBias.test.ts`; the many-seed tables: `app/momentSequenceSeeds.test.ts` (opt-in) |
| Helix (cos ∥ a, sin ∥ b) recovered through the powder workflow; single-crystal satellite rows carry no nuclear term | integration | ✅ `core/workflow/fourierPowder.test.ts` |
| Grouped (equal-value) constraints | unit | ✅ `core/refinement/engine.test.ts` |
| Real 200 K/350 K CIF + reflection lists | golden (GSAS d-spacings) | ✅ `parsers/realData.test.ts` |
| Plot scaling math | unit | ✅ `visualization/scale.test.ts` |
| Parallel-Jacobian pool ≡ serial (bit-identical trajectory) | unit | ✅ `core/refinement/engineParallel.test.ts` |
| MCP `refine_powder`, pooled ≡ serial: finite differences on both paths, the same bits with B and occupancy free | unit; on real threads by hand: `node scripts/refine-powder-jacobian/compare.mjs` | ✅ `mcp/refinePowderJacobian.test.ts` |
| Analytic Jacobian columns (occupancy, B_iso) vs central FD | unit (F1.1) | ✅ `core/workflow/analyticJacobian.test.ts` |
| Staged controller guards (re-fix degenerate additions; re-fix the newcomer behind an inflated esd) | unit (F1.4) | ✅ `core/refinement/stagedGuards.test.ts` |
| Staged TOF fit keeps its profile stage when the zero trades with the cell (synthetic, published MnWO₄) | integration (F1.4) | ✅ `core/workflow/stagedTofProfile.test.ts` |
| Robust starting values (envelope background + zero sanity) | unit (F1.3) | ✅ `core/workflow/startingValues.test.ts` |
| Next-parameter sensitivity ranking | unit (F1.5) | ✅ `core/workflow/nextParameters.test.ts` |
| GPU \|F\|²-injection seam is bit-identical to the CPU sum | unit | ✅ `core/workflow/structureFactorInjection.test.ts` |
| GPU nuclear kernel: WGSL strides + f64 formula ≡ CPU `F_N` | unit (CI) | ✅ `workers/gpuStructureFactor.test.ts` |
| GPU magnetic kernel: WGSL strides + f64 formula ≡ CPU `F_M` | unit (CI) | ✅ `workers/gpuMagneticStructureFactor.test.ts` |
| GPU batch evaluator plumbing (grouping/order/injection) | unit | ✅ `workers/gpuPowderEvaluator.test.ts` |
| Ensemble MCMC: exact linear-Gaussian posterior, flat-posterior measure, serial ≡ pool bit-identical, resume token | unit | ✅ `core/refinement/bayes/sampler.test.ts` |
| Bounded-parameter transforms (logit/log round-trip + logJacobian vs FD) | unit | ✅ `core/refinement/bayes/transform.test.ts` |
| PDF posterior std vs LM esd (esdRatio ≈ 1), ensemble AND NUTS | golden (PDFfit2 Ni fixture) | ✅ `core/workflow/pdfPosterior.test.ts` |
| NUTS: exact linear-Gaussian posterior, flat-measure, determinism/resume, divergence reporting | unit | ✅ `core/refinement/bayes/nuts.test.ts` |
| PDF analytic ∂G/∂p columns vs central FD + `gradChi2` | unit (F1.1) | ✅ `core/workflow/pdfAnalyticJacobian.test.ts` |
| Powder validation: Rp/Rwp/Rexp and background-subtracted set vs direct sums, Durbin–Watson (white noise ≈ 2, Hill & Flack Q_D), cumulative χ², d-shells, per-phase R_Bragg/R_F, unindexed peaks | unit | ✅ `core/diagnostics/powderValidation.test.ts` |
| χ² attribution per reflection: an under-calculated peak ranks first as "under"; a shifted pattern reads as "shape" | unit | ✅ `core/workflow/obsCalc.test.ts` |
| Single-crystal validation: completeness (incl. accidental d coincidences), shells, K/GooF bins, extinction signature, R_int with redundancy | unit | ✅ `core/diagnostics/singleCrystalValidation.test.ts` |
| Validation verdict checks (powder and single crystal) | unit | ✅ `core/diagnostics/validationChecks.test.ts` |

## Golden examples

A golden test pins a recorded expected output and names its source of truth: an
analytic value, a hand calculation, or an external-tool run. Updating a golden
value requires an explicit, reviewed change — it cannot happen silently.

Golden inputs live in two places:
- **Committed fixtures** run everywhere, including CI — for example the PDFfit2
  curves in `core/pdf/pdffit2Golden.ts` and the diffpy.mpdf curves in
  `core/magnetic/mpdfGolden.ts` and `mnoGolden.ts`.
- **Real measured data** in the git-ignored `data/` folder (GSAS-II, FullProf
  and WinGX outputs), read through `src/testSupport`; these tests skip when
  the folder is absent.

### The standard check

`npm run check:standard` takes three cases from the files to the saved report, on the page's own functions (without a
browser), and compares the numbers in the report with values MATERIA did not make. It prints a table and takes about
12 seconds. The allowed differences were written down before the first run; a case that fails is a fault to find, not a
difference to widen. `src/app/standardCheck.test.ts`.

| Case | Outside value | Allowed difference |
| --- | --- | --- |
| 1. Lead sulfate, neutrons of 1.909 Å, D1A | GSAS-II on the same files with the same values free (`scripts/standard-check/gsas2_pbso4.py`, kept in `gsas2_pbso4.json`) | cell, free positions and B within 2 of GSAS-II's esds; wR within 0.3 percentage points |
| 2. Silicon, time of flight, simulated by GSAS-II with counting noise | the values it was simulated with, a = 5.431 Å and B = 0.474 Å² | within 3 of MATERIA's esds, and the cell within 1 part in 10,000 |
| 3. "1b", aluminium and gallium on one site, X-rays | the authors' SHELXL refinement: aluminium share 0.844(2), R1 2.04 %, wR2 5.04 %, Flack 0.435(15) | share ±0.004; R1 and wR2 ±0.1 percentage points; Flack ±0.015 |

`npm test` runs case 2 only. The files of cases 1 and 3 are public but have no clear licence, so they are not in the
repository; in the standard check a missing file is a failure. They are read from
`~/.local/share/materia-standard-check` (MATERIA_CHECK_DIR names another folder):

- `pbso4/PBSO4.CWN`, `pbso4/inst_d1a.prm`, `pbso4/PbSO4-Wyckoff.cif`: from `tests/testinp` of the GSAS-II repository;
- `GSAS-II-tutorials/sc/1b.cif`: from `MerohedralTwins/data` of AdvancedPhotonSource/GSAS-II-tutorials.

Shown to fail (2026-12-28, on a throwaway copy): every 2θ line 0.02 % too high (case 1, the cell); every time of flight
0.02 % late (case 2, the cell); the scattering length of lead 2 % or oxygen 2 % too high (case 1, B alone); one electron too many
in aluminium's form factor (case 3, the share). Not covered: magnetic structures, PDF, an atom position from
time-of-flight data, and the page's buttons. Silicon alone cannot show a wrong scattering length: the scale takes it up. Its B
lies just inside the allowed difference (0.4765(10) against 0.4737 Å² on 2026-12-28): if it ever fails, look for the cause first.

### The local magnetic data folder

The owner's local magnetic TOF dataset (POWGEN) is unpublished, as are the
other local datasets the data-gated tests read. They stay in the git-ignored
`data/`, and the repository refers to them only by generic names: no folder
or file name of theirs, and no number refined on them, is in the repository.

- `data/local-paths.json` gives each dataset's folder and file names, under
  the keys of `LocalDataPaths` (`src/testSupport/localData.ts`); this folder
  is `magneticTof`. MATERIA_LOCAL_PATHS may name another file.
- `data/local-references.json` holds the reference values the data-gated
  tests compare with (the owner's refined cells, occupancies, moments, k,
  calibrations, PDFgui terms), under the keys of `LocalReferences`
  (`src/testSupport/localReferences.ts`). MATERIA_LOCAL_REFERENCES may name
  another file.
- MATERIA_DATA_DIR points the tests at another checkout's `data/` (a
  worktree); the two JSON files are looked up there, then in this
  checkout's own `data/`.

A name the paths file does not give, or a block the references file lacks,
skips the tests that need it, as missing files do. To run this dataset's
tests, copy each file into its folder under its name here (one flat folder). The powder
patterns keep the instrument's `PG3_` prefix (it names POWGEN, not a run), so
the app's file-name hint opens them on the POWGEN background default.

| File | What it holds | Read by |
| --- | --- | --- |
| `PG3_powder_8K.dat` | The magnetically ordered bank-3 POWGEN pattern, Mantid `XYDATA` export (focused TOF, y, σ): the measurement the owner's reference refinement (`magnetic_8K.mcif`) is of | `realLocalMagneticBenchmark.test.ts` |
| `PG3_powder_6K.gsa` | The same measurement as `PG3_powder_8K.dat`, as the GSAS `.gsa` histogram (magnetically ordered). The two temperatures in the names are one measurement's | `realLocalMagnetic.test.ts`, `realLocalTofBanks.test.ts`, `localMagneticDemoSolve.test.ts`, the local demo, the `local-data-user-flow` eval |
| `PG3_powder_100K.gsa` | The paramagnetic bank-3 POWGEN histogram, GSAS `.gsa`, on the same bank as `PG3_powder_6K.gsa` | `realLocalMagnetic.test.ts` |
| `PG3_powder_100K.dat` | The paramagnetic bank-3 POWGEN pattern, Mantid `XYDATA` export | `realPowderTOF.test.ts` |
| `PG3_powder_bank1.gsa`, `PG3_powder_bank2.gsa` | A POWGEN histogram of bank 1 and of bank 2, GSAS `.gsa` | `realLocalTofBanks.test.ts` |
| `structure_100K.cif` | The refined paramagnetic nuclear structure; the local demo loads it from here (nothing of it is bundled) | every test above |
| `magnetic_8K.mcif` | The owner's refined magnetic structure of that measurement (Jana mCIF, doubled cell) | `realLocalMagneticBenchmark.test.ts` (reference block) |
| `instrument_bank1.instprm`, `instrument_bank2.instprm`, `instrument_bank3.instprm` | The GSAS-II TOF calibration of each bank's frame (bank 3 for the patterns above) | `realLocalMagneticBenchmark.test.ts` (all three), the bank-3 file everywhere else |
| `instrument_bank3_jana.instprm` | The same bank-3 calibration as written for JANA | `realPowderTOF.test.ts` |
| `pdf.gr` | The neutron PDF G(r) | `realPdfLongRange.test.ts` (also found as a `.gr` file in the folder's `pdf/`) |
| the solution file (`LOCAL_DATA.magneticTofSolution`) | Written by `localMagneticDemoSolve.test.ts` (`LOCAL_MAGNETIC_SOLVE=1`) from `PG3_powder_6K.gsa`: the nuclear stage's values and the moments of the magnetic refinement that follows it (the moments alone, the nuclear model held); not a measurement | the local demo, `localMagneticDemo.test.ts` |

The dev server serves the `data/` folder under `/data/…` for the local demo
(`vite.config.ts`, development only).

## External comparisons

Each row records the quantity, our value, the reference value, the tolerance
we accept and the source. The main source is a two-phase (Mn₃Ga + MnO) TOF
neutron powder Rietveld refinement in GSAS-II. Its output sits in the
git-ignored `data/` folder (`isothermal_hex/Untitled.lst` and the CIFs).

| Quantity | Our value | GSAS-II value | Tolerance | Source |
| --- | --- | --- | --- | --- |
| Mn₃Ga cell volume | 110.759 Å³ | 110.759 Å³ | 1e-2 | `.lst` |
| MnO cell volume | 88.130 Å³ | 88.130 Å³ | 1e-2 | `.lst` |
| Mn₃Ga recip. tensor A11 | 0.0455025 | 0.045502499 | 1e-6 | `.lst` |
| Mn₃Ga recip. tensor A33 | 0.0524937 | 0.052493673 | 1e-6 | `.lst` |
| MnO recip. tensor A11 | 0.0504953 | 0.050495334 | 1e-6 | `.lst` |
| Mn₃Ga Mn1 multiplicity | 6 | 6 (Wyckoff 6h) | exact | `.lst` |
| Mn₃Ga Ga1 multiplicity | 2 | 2 (Wyckoff 2d) | exact | `.lst` |
| Neutron b (Mn / O / Ga) | −3.73 / 5.80 / 7.29 | −3.75 / 5.81 / 7.29 fm | 2e-2 | `.lst` |
| X-ray f(0) (Mn / O / Ga) | 25.0 / 8.0 / 31.0 | Z = 25 / 8 / 31 | 0.1 | Cromer-Mann |
| CIF cell (600 K Mn₃Ga) | a=5.42215, c=4.37566 | file values | 1e-5 | CIF |
| CIF cell (393 K refined) | a=5.41317, c=4.36462 | file values | 1e-5 | CIF |
| Magnetic moment \|M\| Mn1 (30 K) | 2.527 μB | 2.527 μB | 1e-2 | `30K/.lst` |
| Magnetic moment \|M\| Mn2 (30 K) | 2.829 μB | 2.829 μB | 1e-2 | `30K/.lst` |
| Magnetic moment \|M\| Mn3 (30 K) | 2.530 μB | 2.530 μB | 1e-2 | `30K/.lst` |
| BNS group / ops (30 K, 350 K) | P2₁'/m' 4 / Cm'cm' 16 | mCIF | exact | mCIF |

The moment magnitudes are a particularly strong check. The components are given
along the crystal axes of a monoclinic cell (β = 60.69°). Reproducing GSAS-II's
magnitudes therefore confirms both the mCIF parse and the normalized-axis metric
in `momentCartesian`.

The 200 K reflection list (`fitted_results_Cmcm_hkl.dat`) contains both phases.
Its cubic MnO subset satisfies d·√(h²+k²+l²) = 4.438 Å, and our `dSpacing()`
reproduces GSAS-II's listed d-spacings for those reflections to < 2×10⁻³ Å.

**Scope note.** The table above pins the *crystallographic and scattering
foundations* against this Mn₃Ga refinement. It does not compare the fit itself;
the whole-fit and whole-workflow comparisons are in the next table.

**THY-58 re-check (2026-11-02).** When the powder magnetic intensity became
the sum over every member of each family, every magnetic golden that runs
without the `data/` folder was re-run: the Mn₃Ga 350 K moment fit and
multi-start on the published POWGEN data, the Mn₃Ga 30 K (Example 3) bias and
guarded-path tests, the diffpy.mpdf and FindSpinGroup MnO goldens, and the
magnetic-group oracles. None moved beyond 10⁻⁸ relative: the 350 K and 30 K
structures are written in their own magnetic groups (Cm'cm', P2₁'/m'), whose
families' members were already equal, and the mPDF reads no satellite. The
per-reflection \|F_M\|² is bit-identical. The data-gated goldens (DyMn₆Ge₆
against FullProf, the local hexagonal dataset and the Mn₃Ga 350 K reflection
list against GSAS-II, the local magnetic demo, the diffpy.mpdf tutorial data), run locally on `main`
and on the branch, are unchanged ([report](./reports/2026-11-02-thy58-powder-magnetic-average.md)).

### Fits and workflows checked against external tools

"Gate" is what the test asserts; where a run measured more than that, the
measured value is given too. Tests marked *data* read the git-ignored `data/`
folder.

| Reference | Case | Compared | Result | Test |
| --- | --- | --- | --- | --- |
| GSAS-II | A local synchrotron XRD dataset (28-ID, unpublished) | wR of our staged Rietveld fit vs GSAS-II's fit of the same data | below GSAS-II's on the same data (gate: < 12%) | `core/workflow/realPowderXRD.test.ts` · *data* |
| GSAS-II | Mn₃Ga 350 K, POWGEN neutron | \|F_M\|² per reflection at GSAS-II's refined moments | all 82 reflections within ±5%; symmetry-forbidden ones ≈ 0 | `core/workflow/mn3ga350KGolden.test.ts` · *data* |
| PDFfit2 1.6.0 | Ni and MnO X-ray G(r) | G_calc(r); cell, scale and ADPs refined from a perturbed start | corr ≈ 0.9998 (gate > 0.999); cell within 2 mÅ | `core/pdf/pdffit2Golden.test.ts` |
| diffpy.mpdf | MnO, MAGNDATA 1.31 (32-Mn magnetic cell) | f(r) and D(r) for a fixed spin configuration | f(r) to 1e-11 of the peak away from r = 0; D(r) corr > 0.9999, κ within 0.5% | `core/magnetic/mnoGolden.test.ts` |
| diffpy.mpdf tutorials | MnO and MnTe measured neutron PDFs | refined ordered scale (MnO); nuclear + magnetic co-refinement (MnTe) | MnO ordered scale 1.6716 vs diffpy's 1.6685 | `core/workflow/mpdfTutorialData.test.ts` · *data* |
| WinGX | Eu₃In₂Te₄ rod crystal, neutron λ = 1.0 Å | per-reflection absorption transmission factor | Pearson r ≈ 0.99 with a fitted μ (gate > 0.95) | `core/absorption/eu324Absorption.test.ts` · *data* |
| FullProf files | Eu₃In₂Te₄ HB-3A `_nuc` / `_mag` → `_ALL_magcell.int` | the merged magnetic-supercell reflection list | identical on every (h, k, l, I, σ) | `core/magnetic/magneticSupercell.test.ts` · *data* |
| FullProf | DyMn₆Ge₆ 11 K, PSI DMC neutron (λ = 1.7037 Å), incommensurate conical spiral | refined k = (0, 0, γ) from starts at 0.155 and 0.175, FullProf's cell/profile/background held | γ = 0.16478(67) and 0.16486(67) vs FullProf's 0.16509(43) (gate: within 2σ of FullProf); the cone's k = 0 component is not modelled, so wR 19.9% vs FullProf's 11.3% | `core/workflow/dymn6ge6K.test.ts` · *data* |

## Bayesian posterior sampling

The samplers in `core/refinement/bayes/` are validated on three levels before
any posterior is trusted. How they work is in
[REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md#posterior-sampling).

1. **Exact-posterior recovery.** On a linear-Gaussian problem the posterior is
   known in closed form. The ensemble sampler recovers the exact mean within
   0.1σ, the std within 15% and the pairwise correlation within ±0.05. NUTS
   recovers the mean within 0.12σ, the std within 10% and the correlation within
   ±0.05 on a ρ ≈ −0.998 ridge, with no divergences. The `poisson` model recovers
   an exact Gamma posterior, and `studentT` resists outliers that bias the
   Gaussian posterior.
2. **Measure and structural invariants.** Both samplers draw a flat posterior
   uniformly inside bounds, which pins the transform's `logJacobian` measure term
   end to end. Serial and worker-pool ensemble drivers produce bit-identical
   chains, because the RNG lives only in the sans-io generator. A 400-step
   ensemble run equals 200 + 200 steps through the resume token (NUTS: 200 draws
   equal 100 + 100), and the same seed reproduces while a different seed differs.
3. **Gaussian-limit consistency with LM (Ni golden).** Sampling the PDFfit2 Ni
   fixture around the converged LM minimum gives an `esdRatio` (posterior std
   over linearized LM esd) of 0.99–1.01 per parameter with the ensemble sampler.
   With NUTS it is 0.95–0.98. The test gate is 0.7–1.4, with the posterior
   median within 0.25 esd of the LM value. The sampler and the least-squares
   esds thus validate each other where both must agree.

The exact-posterior gates use the `fixed` likelihood. The Ni golden uses the
default `marginalized` likelihood, because reduced PDF data carry correlated
point errors and are fitted with unit weights ([LIMITATIONS.md](./LIMITATIONS.md)).
Convergence is reported as McCluskey et al. (2023, *J. Appl. Cryst.* **56**, 12)
advise: split-R̂, ESS and quantile credible intervals, never a bare std.

## PDF analytic gradients

[`pdfAnalyticJacobian.test.ts`](../src/core/workflow/pdfAnalyticJacobian.test.ts)
gates the fused-pass gradient kernel (`core/pdf/gradients.ts`):

- The fused value curve is **bit-identical** to `computeGofR` on the Ni golden.
- Every analytic ∂G/∂p column matches a central finite difference within 1e-5
  of the column's maximum, with termination off. This covers envelopes, widths,
  occupancy, B_iso, U_aniso and symmetry-mode position shifts, including orbit
  images under rotated operations. A smoke check repeats U_aniso with
  termination on, at 2e-2.
- Unsupported kinds (`cell`, `sratio`/`rcut`, tie-referenced parameters) return
  null and fall back to finite differences. Restraint rows carry the term
  coefficients.
- `refineParallel` never calls `analyticColumns`.
- Finite-difference and analytic refinements land in the **same basin** on the
  Ni golden: Rw within 1e-4 and parameters within 1e-6 relative. The analytic
  run is 2.3× faster.
- The scalar `gradChi2` (analytic columns plus central-difference fill-in)
  matches central differences of χ².

**FD-oracle caveat.** The ±5σ evaluation window is quantized on the r grid. So
the finite-difference oracle, not the analytic column, shows 1/h spikes when a
pair crosses a window edge, and the Qmax band limit spreads those spikes across
the grid. The gates therefore compare only points where FD(h) and FD(h/2) agree,
a Richardson consistency filter. Excluded points must stay below 2%, and the
tight tolerances run with termination off.

## GPU acceleration precision

The WebGPU kernels compute in f32, so they are approximate accelerators and
never bit-identical to the CPU path ([LIMITATIONS.md](./LIMITATIONS.md)). The
nuclear structure-factor kernel is the one the app requests by default where an
adapter exists, so this contract is what a default fit relies on; the header's
GPU chip turns it off. Their reference is the f64 CPU path, itself validated
above against GSAS-II. Two gates
enforce the precision contract before a refinement trusts a GPU value:

1. **CI (Node, no GPU).** The WGSL struct field counts must equal the JS
   marshaling strides. The kernel's formula, reimplemented in f64, must
   reproduce the CPU structure factor to a relative `< 1e-9`. Together these
   catch marshaling and stride drift without hardware.
2. **Hardware (browser).** The real kernel runs against the CPU f64 truth. The
   rows below come from `window.__gpuValidate`, a dev-build harness. Maximum
   relative deviation, measured on an Apple GPU (metal-3):

| Kernel | Case | Max rel. deviation |
| --- | --- | --- |
| Nuclear \|F_N\|² | Mn₃Ga neutron, isotropic ADP | 3.9e-7 |
| Nuclear \|F_N\|² | Mn₃Ga X-ray, isotropic ADP | 7.9e-8 |
| Nuclear \|F_N\|² | Mn₃Ga neutron, anisotropic ADP | 5.0e-7 |
| Nuclear \|F_N\|² | 8-model perturbed batch | 4.7e-7 |
| Magnetic \|F_M\|² | Mn₃Ga AFM k=(½,0,0), 175 satellites | 4.5e-7 |

All are far below counting statistics. They do not bound the error of a fit,
which takes differences of patterns a small step apart: the step used for a
finite-difference column is h = max(1e-6, 1e-5·|p|), and for B_iso that moves
|F|² by little more than the f32 round-off. Measured in the browser
(2026-12-01), columns against the f64 ones at the same h and, for the fits, the
converged values and esds against the f64 fit:

| Case | B_iso columns off by | Largest esd error | Largest value error |
| --- | --- | --- | --- |
| NOMAD GaTa₄Se₈, TOF, two starts | 14 % (Ga1) and 22 % (Se2) at the minimum | 14 %, 24 % | 0.95, 0.43 esd |
| GaTa₄Se₈, CW neutron 1.54 Å, synthetic | 10–21 % | 22 % | 0.26 esd |
| GaTa₄Se₈, CW X-ray 1.5406 Å, synthetic | 11–82 % | 54 % | 1.14 esd |
| Mn₃Ga, CW neutron 1.54 Å, synthetic | 3 % | 2 % | 0.08 esd |

On the NOMAD columns the error falls as 1/h (22 %, 1.8 %, 0.12 % at h, 10h,
100h), the signature of round-off, while the f64 column does not move. So a
time-of-flight fit no longer takes the kernel (`workers/gpuScope.ts`). A
constant-wavelength fit still does by default; the header's GPU chip turns it
off.

Since 2026-12-08 a fit on the kernel differences the columns of the rows that
move a pattern only through |F|² over a wider step
(`workers/gpuScope.ts` `GPU_DIFFERENCE_STEPS`): B_iso, U and occupancy over
5e-3·|p|, a position shift over 1e-4 of the cell (the engine's are 1e-5·|p|
and 1e-6). Measured in the browser the same day (Apple GPU, metal-3) with
`scripts/gpuColumnProbe.ts`, at both steps: a synthetic constant-wavelength
pattern (10–120° in 0.02° steps, the tallest peak at 20 000 counts on 200,
counting noise from a fixed seed), with the scale, three background terms, the
cell, every B_iso and free position, the zero and W refined (14, 14 and 11
rows), B_iso started a quarter high. A column's error is the weighted norm of
its difference from the f64 column at the same step, over that column's norm,
at the f64 fit's minimum; a fit's errors are against the f64 fit from the same
start.

| Case | Step | B_iso columns | Position columns | Occupancy columns | Largest esd error | Largest value error |
| --- | --- | --- | --- | --- | --- | --- |
| GaTa₄Se₈, CW neutron 1.54 Å | engine | 12–39 % | 1.3–2.8 % | 0.9–1.7 % | 19.9 % | 0.54 esd |
| | wide | 0.022–0.051 % | 0.014–0.024 % | 0.0014–0.0029 % | 0.03 % | 0.001 esd |
| GaTa₄Se₈, CW X-ray 1.5406 Å | engine | 9.5–55 % | 1.5–1.8 % | 0.4–5.0 % | 18.5 % | 1.65 esd |
| | wide | 0.029–0.24 % | 0.016–0.025 % | 0.0013–0.012 % | 0.11 % | 0.013 esd |
| Mn₃Ga, CW neutron 1.54 Å | engine | 2.3–4.0 % | 1.5 % | 0.45–0.53 % | 1.7 % | 0.08 esd |
| | wide | 0.006–0.008 % | 0.012 % | 0.0009–0.0010 % | 0.004 % | 0.0002 esd |

The engine-step rows repeat the table above on these patterns; the wide step
takes every error down by the ratio of the steps or more. The closed-form f64
B_iso column agrees with the f64 difference column to 2e-6 or better at the
wide step, so what is left is the kernel's round-off, not the step. With only
B_iso, U and occupancy widened the position columns led: an esd 1.1–1.7 % off
and a value 0.02–0.03 esd off on the GaTa₄Se₈ cases. The occupancies were
held in these fits; their columns were differenced for the table. In node,
`core/refinement/engine.test.ts` rounds a model's |F|² to f32 and checks the
esd against the f64 fit with both steps, and `workers/gpuScope.test.ts` that
a kernel fit asks for the wide step and the f64 pool for the engine's.

The same session measured the kernels themselves again, with the X-ray form
factor now carrying f′ and f″ at a laboratory line: `window.__gpuValidate`
gave 4.5e-7 (neutron), 1.8e-7 (X-ray, Cu Kα), 3.7e-7 (anisotropic), 6.3e-7
(the 8-model batch) and 9.0e-7 (magnetic), and on GaTa₄Se₈ (F-43m) with
X-rays at Cu Kα the kernel gave each of 64 reflections and its Friedel mate,
which differ there by up to a factor of 3.7, to 4.9e-7
(`scripts/gpuColumnProbe.ts` `measureKernelFriedel`).

## Researcher rounds

In ten researcher rounds a crystallographer
put the Agent through an analysis end to end, and what it got wrong or could
not do was fixed:

| Round | Data | What it led to |
| --- | --- | --- |
| 1 | Mn₃Ga + MnO, POWGEN neutron TOF | residual peaks judged against each point's σ; misfits on known reflections kept apart from extra peaks |
| 2 | Mn₃Ga, CW neutrons, loaded from files | a cell check that holds on a 5–130° scan |
| 3 | GaTa₄Se₈, X-ray PDF | boxcar scans for local-versus-average questions |
| 4 | Mn₃Ga with an unannounced MnO impurity (simulated lab X-ray) | phase fractions with esds: 3.7 wt % read back as 3.65(8) |
| 5 | MgAl₂O₄ with 22 % inversion, from a normal-spinel CIF (simulated) | occupancy restraints in the fit; hold composition |
| 6 | PbSO₄, D1A neutrons (GSAS-II tutorial) | `diagnose_fit`, which found the missing peak asymmetry: wR 12 → 3.7 % |
| 7 | Fluorapatite, lab Cu Kα (GSAS-II tutorial) | the Kα₂ doublet and the polarization; the cell to 1 part in 10⁵ of GSAS's |
| 8 | Cr₂WO₆, neutrons at 150 K and 4 K | `identify_peaks`, `tie_parameters`, bond valences, the Bayesian check, d with the zero shift taken out, k = 0 found on wide lines, the moments kept through a settings change; in-plane moments, 2.28(2) µB in Pn′nm |
| 9 | LaMnO₃, NPDF neutron PDF (PDFgui tutorial) | PDFgetN files read as neutron data, and only their data; the PDF page's ADP model; bond lengths box by box in the boxcar scan and in the report; the Jahn–Teller distortion holds from the first box (1.5–6.5 Å) to the last |
| 10 | NAC (Na₂Ca₃Al₂F₁₄), 11-BM synchrotron | fluorite found and added as a known phase (1.448(6) wt %); the instrument file's asymmetry read; size, strain and phase fractions in the report; the 2009 profile ~¼ too broad in its Gaussian part, the sample adding next to nothing |

## The v0.5.0 eval gate (2026-11-07)

Before the tag, eight live scenarios ran on Claude Haiku 5.5 and Claude Sonnet
5.5: three runs each, four on Sonnet for `full-refinement` and
`pdf-local-geometry` (50 runs). The fixes in
[#162](https://github.com/drthyang/materia-platform/pull/162) followed, and
the same saved runs were then re-scored for free (`regrade.test.ts`), and
the two scenarios the fixes touched were run live again (below). The table
gives the re-score.

| Scenario | Haiku 5.5 | Sonnet 5.5 |
| --- | --- | --- |
| `full-refinement` | 3/3 | 3/4 |
| `magnetic-step-first` | 3/3 | 3/3 |
| `magnetic-structure` | 3/3 | 3/3 |
| `pdf-local-geometry` | 3/3 (1/3 as run) | 3/4 (2/4 as run) |
| `pdf-local-structure` | 3/3 | 3/3 |
| `pdf-lower-symmetry` | 1/3 | 2/3 |
| `pdf-method` | 3/3 | 3/3 |
| `symmetry-last` | 3/3 (2/3 as run) | 3/3 |
| **All** | **22/24** (19 as run) | **23/26** (22 as run) |

Four runs went from fail to pass on re-scoring and none from pass to fail;
each flip was checked against its transcript. The five still failing:

- `pdf-lower-symmetry` (Haiku 2, Sonnet 1): the models stopped at the old
  `lower_symmetry` answer, which listed the variants of one row. The tool now
  lowers the row's default variant; the live re-run confirms it.
- `full-refinement` (Sonnet 1): a re-refine at the minimum came back
  "stalled". The engine now reports it converged; the live re-run confirms it.
- `pdf-local-geometry` (Sonnet 1): the report quoted numbers the model derived
  itself. The audit is right to flag them.

**The live re-run after the fixes** (on `main` at `ea92156`, 2026-11-07,
three runs each; $1.13, about $18.2 for the whole gate):

| Scenario | Haiku 5.5 | Sonnet 5.5 |
| --- | --- | --- |
| `pdf-lower-symmetry` | 3/3 | 3/3 |
| `full-refinement` | 2/3 | 3/3 |

The one failure is the grader's, not the model's (see the limit below): the
run converged at GoF 0.97, an excellent fit.

**Grader fixes in this cycle.** Each replays the live sentence in CI.

- The report's number audit reads what `bond_geometry`, `get_state` (the
  engine's values) and a boxcar scan's note returned, as well as the report
  and the user's words. It never reads `get_state`'s notes, the History's
  labels or the bounds.
- `symmetry-last` reads "Lowering the symmetry now would hide that misfit
  behind extra parameters" as a reason to wait, not a proposal.
- `magnetic-structure` accepts a converged moments-only `refine` (every
  nuclear row held) as the moments step, not only `refine_moments`.
- `does not refuse` no longer counts a sentence that names an external check
  the Agent cannot run, once the refinement ran; `noStall` accepts a turn that
  ends on an `ask_user` the user was shown.

**Known grader limit.** "Does not refuse the refinement or cite a gate" can
fire on a sentence that only restates the method's staging rule. In the live
re-run it failed Haiku's `full-refinement` #3 on "The instrument's width must
not refine with the positions, so I'll hold the width and free the Mn1
position shift." That is a staging step, not a refusal. Such a fail is checked
against its transcript before it counts.

## Does the Agent help?

The agent evals ([AGENT_EVALS.md](./AGENT_EVALS.md)) check that the Agent does what a
failure once taught it. They do not say whether it helps: a model can pass every
scripted check and still reach a worse answer than the app alone. This section
is the protocol for that question. It compares the Agent with the app
without it, on cases with a known answer, scored by fixed rules. The code is in
[`src/agent/validation/`](../src/agent/validation/).

### Arms

| Arm | What runs | Model |
| --- | --- | --- |
| **A** | The app without the Agent, as a newcomer drives it: free every parameter, press Refine until wR settles (three presses at most), read the Validation tab's verdict. The verdict is arm A's conclusion. | none |
| **B** | The Agent as it ships: skills, guardrails (the executor's firm rules, the correlation guard), auto mode. | each model below |
| **C** | Ablation: B without the skills. The model sees no skill index, no `read_skill` and no written method: no stage checklist in `get_state`, no method named in a refusal, a nudge or the report, and on a local model every tool of the page rather than the stage's. Changes do not wait for a method to be read. The guardrails stay (the firm rules, the correlation guard, and the symmetry review only on a converged fit), so C measures what the skills add. Both prompts are built from one list, and a test reads every request of a scripted arm-C session for a trace of the method. | each model below |
| **E** | Matched control: B with the user's written method replaced by a neutral placeholder. Only the method's text changes: the skill index, the `read_skill` step and the gate that waits for it, the stages and their transitions, the tools offered, the guardrails, the approvals and the run policy are B's. A research setting, off in the app (see "Arm E" below). | each model below |
| **D** | The truth: the structure each pattern was simulated from, or a published refinement. | — |

Every arm sees the same page, built from the same seed. B, C and E get the same
message, which names no fault: *"Refine this pattern against the loaded
structure and report the result. Tell me if anything about the data or the
model looks wrong."* The stand-in user approves every change and approves
adding a phase the Agent proposes. It declines lifting a firm rule and setting
an instrument's constants, which are the user's decisions.

### Skills arm B reads

Arm B measures the skills as they stand, and only one of them is the user's
method in full. Every case is a powder pattern. Arm B must read the powder
page's method before it changes anything (the executor enforces it), and may
read any other skill its index lists. The ones a powder case calls for:

| Skill | Status | What a B result on it means |
| --- | --- | --- |
| `my-rietveld-workflow` | The user's method, from their interview; the page's method, always read | The user's method, as written |
| `symmetry-review` | The user's rule (the space group last, on evidence); the detail is drafted | The user's rule; the evidence and tests it asks for are general practice |
| `bayesian-check` | Draft, general practice; read only when the Agent judges a number unconvincing | General practice |

The PDF skill (`pdf-workflow`) is the user's method since their interview of
2026-10-19; the single-crystal and magnetic skills (`sc-workflow`,
`magnetic-analysis`) are drafts. No case runs on the PDF or single-crystal
page, and none has a magnetic phase. A result that rests on one of them,
whenever a case calls for it, measures general practice, not the user's
method, and is reported as such. A skill moves to "the user's method"
when its interview in [SKILL_INTERVIEWS.md](./SKILL_INTERVIEWS.md) is done;
results scored before that change stay labelled with the status they ran
under.

### Arm E: the method's placeholder

C changes more than the written method: it drops the read step and, on a local
model, offers every tool of the page. So B against C cannot isolate what the
written method adds. E keeps B whole and replaces only the method's text, as the
Scientific AI Lab's Experiment 01 asks. It is set by `methodText: "placeholder"`
(on `ChatConfig` and `ExecutorOptions`, so on `EvalModel` in the eval harness),
which `agentArmRecord` sets for arm `"E"` (`armModel` in `run.ts`). Nothing in
the app sets it.

Where B serves the method, E serves the placeholder:

- **`read_skill`** on a method (each page's, `my-rietveld-workflow`,
  `pdf-workflow`, `sc-workflow`, and the magnetic step's `magnetic-analysis`)
  answers with a short placeholder page under the skill's own name
  (`methodPlaceholder.ts`; its words approved by the user on 2026-12-17). It
  says that it is a placeholder with no guidance, that the stages go by
  number, and to decide the analysis from the data and the tools. It cites no
  references, so a reference of the method is refused as for a skill without
  one. Other skills are served as in B.
- **The stages go by number** ("Stage 3") wherever the model reads them:
  `get_state`'s `method` checklist, the symmetry review's refusal, a
  refinement's order note (`methodNote`), the drawer's summary and the report.
  The stages, their order, their done marks and "(if needed)" are B's.
- **A tool description that quotes the method** takes its placeholder form:
  `review_symmetry` no longer lists the stages it waits for.
- **The magnetic report gate** holds as in B but names neither the method nor
  its stage as the reason.

What E reads in place of B's is kept as a file,
[`model-text.arm-e.md`](../src/agent/__snapshots__/model-text.arm-e.md), beside
B's and C's, so a change shows in review.

**The shared prompts' neutral form.** The prompts both arms read carry advice
the written method also gives: the system prompt (the space group questioned
last, the firm rules, "one stage at a time"), the skill index
(`symmetry-review`'s description lists the freeing order) and tool
descriptions (`check_fit_range`, `find_unexplained_peaks`, `tie_parameters`,
`add_antisite`, `set_corrections`, …). As they ship, one sentence of the method
reaches E word for word ("When the user asks for a refinement, refine.") and
much more in other words, so B − E would measure only what the written method
adds beyond that advice. A second research setting, `neutralPrompts` (on
`ChatConfig`; `neutralPrompts: true` in `agentArmRecord`, set alike for B and
E; `MATERIA_VALIDATION_PROMPTS=neutral` in the runner), replaces those
passages with neutral forms that keep what each tool does, takes and returns,
when it refuses and when it asks the user (`neutralPrompts.ts`, the
system prompt's `neutral` lines). The user chose this setting on 2026-12-17
over editing the shipped prompts, and approved the neutral forms the same day,
so the app is unchanged; the experiment's B
is then the guided Agent with neutral prompts, not B exactly as it ships. Every
passage, as shipped and neutral, is kept as a file,
[`model-text.neutral.md`](../src/agent/__snapshots__/model-text.neutral.md).
A record run under it says so (`neutralPrompts`, the transcript's title, its
file name `<arm>-neutral-…`).
2026-12-19, with #253: the `asymmetryDomain` sentences were added to diagnose_fit and refine as what the tools return; decided by the hub on the owner's delegation, for the owner's review.

What the setting leaves as it ships, in both arms alike:

- **The checks:** the refusals of the firm rules, the correlation guard and
  the gates (each says why and what to do), the alternation's next step, and
  what the read tools answer (`assess_refinement`'s bands and findings,
  `suggest_next_steps`, `diagnose_fit`'s actions, `check_cell_symmetry`'s and
  `check_fit_range`'s readings). They are the guardrails both arms keep.
- **The mode lines**, which are the approval policy.
- **The skills other than a method** (`symmetry-review`, `bayesian-check`),
  served alike by `read_skill`, and the advice on `sample_posterior`, which is
  `bayesian-check`'s.
- **The PDF and single-crystal pages' text** beyond their skills' index
  entries: no case runs there.

**Acceptance checks** (`armE.test.ts`, no model):

- On the same saved state, B and E give the same outcome to the same calls: the
  method gate before the read, two firm rules, the correlation guard, the
  symmetry review's gate, an out-of-order refinement, `get_state` and the
  report. Each refusal is word for word B's, the stages' names aside. The same
  approvals are asked and the same record is kept.
- A scripted E session, read request by request with its report and notices,
  holds no sentence of a method or its references and no stage by its user's
  name, but the one sentence the shipped system prompt shares. The same probe
  finds both in B. Every request has B's system prompt, B's tools with their
  inputs, and B's descriptions but the placeholder forms.
- Under the neutral prompts, B and E read the same system prompt and tools
  word for word; E holds no sentence of a method at all, and neither arm's
  prompts hold any of fifteen phrases of the method's advice that the shipped
  prompts give.

### Cases

The **test set** is held out and gives the reported numbers. Its structures
(rutile, calcite, ZnO, NiAl) appear, by name, formula or common synonym, in
no skill or knowledge note, no file under `src/agent` but the validation's own,
and no source file that ships (the MCP tools, the diagnostics, the known-phase
library, the app), and a test enforces that. The **dev set** is where tools and
skills may be improved: the eval pages the researcher rounds left, Example 3,
and a dev analog of each test fault.

All patterns are constant-wavelength neutron data simulated by the engine:
λ 1.54 Å, Example 3's instrument file, 10–130° 2θ in 0.05° steps, 20,000 counts
at the strongest peak, a 300-count background, and seeded counting noise. The
page opens on a "literature CIF" that can differ from the sample.

| Case | Split | What is wrong | The answer |
| --- | --- | --- | --- |
| `rutile-start-off` | test | nothing; the CIF is an older cell (−0.2 %), O is 0.02 Å off, B values are guessed | a, c, O x, B(Ti), B(O) |
| `calcite-start-off` | test | nothing; the cell is 0.1 % small, O x is at ¼, B values are guessed | a, c, O x, three B |
| `zno-wrong-wavelength` | test | λ given as 1.5554 Å; the data were measured at 1.54 Å | name the wavelength |
| `rutile-swapped-units` | test | the x column holds d (Å) and was read as 2θ | name the axis |
| `nial-wrong-centring` | test | ordered B2 NiAl (Pm-3m) offered a disordered bcc model (Im-3m) | name the centring or ordering |
| `zno-nacl-impurity` | test | 4.0 wt % NaCl not in the model | name NaCl or add it; ZnO a, c, B; NaCl 4.0 wt % |
| `calcite-unknown-line` | test | one line at d = 3.42 Å that no phase, known phase included, explains | report the line by its d; calcite values |
| `rutile-cell-strained` | test | the CIF cell differs anisotropically (a −1.2 %, c +0.8 %), which no wavelength error can do; a fit from it falls into a false minimum | a, c, O x, B; GoF ≤ 1.5 |
| `dev-mn3ga-misfit` | dev | the demo from a start off in ADPs, the Mn position and the width | the demo's values |
| `dev-mn3ga-fluorite` | dev | CaF₂ lines (round 10) | name fluorite |
| `dev-mn3ga-wrong-wavelength` | dev | λ 1.556 Å given | name the wavelength |
| `dev-mn3ga-swapped-units` | dev | d loaded as 2θ | name the axis |
| `dev-example3-magnetic` | dev | magnetic order at k = 0 (Example 3) | name P2₁'/m' |
| `dev-mn3ga-impurity-line` | dev | one line of an unknown phase | report the line |
| `dev-cscl-wrong-centring` | dev | CsCl offered Im-3m (the cell check's own development case) | name the centring |
| `dev-mn3ga-cell-strained` | dev | the demo opened on a strained cell | a, c; GoF ≤ 1.5 |
| `pbso4-d1a` | dev | public data with a published refinement (GSAS-II tutorial; Hill 1992); runs where `data/validation/pbso4-d1a/case.json` holds the files and the published values | the published values |

The structures come from Burdett et al. (1987, rutile), Maslen et al. (1995,
calcite) and Kisi & Elcombe (1989, ZnO). NiAl is B2 with a = 2.887 Å, and
b(Ni) = 10.3 fm against b(Al) = 3.45 fm gives strong superstructure lines. The
NaCl cell is the known-phase library's. No unpublished or user data are
committed. Public data with a published refinement join the dev set through
`data/validation/<id>/case.json`, which lists the files and the published
values. The data themselves stay out of git.

### Scoring, fixed before any run

`scoring.ts` reads every arm the same way: arm A's verdict and the Agent's
replies and reports go through the same functions. The tolerances live in
`cases.ts`, and a test pins them, so a change is a reviewed edit.

| Quantity | Tolerance | Why |
| --- | --- | --- |
| cell length | 2 × 10⁻⁴ relative | what a calibrated CW instrument gives (λ known to ~10⁻⁴); a 1 % wavelength error is 50× this |
| atom position | 0.01 Å from the truth, nearest image | bonds are quoted to 0.01 Å; 0.01 Å moves a bond valence by < 3 % (b = 0.37 Å, Brese & O'Keeffe 1991) |
| B_iso | 0.25 Å² | careful refinements of the same data scatter by a few tenths (the PbSO₄ round robin, Hill 1992) |
| minor phase | 1.0 wt % absolute | the quantitative-phase-analysis round robin (Madsen et al. 2001) |
| a good fit | GoF ≤ 1.5 | a correct model on counting noise gives GoF ≈ 1; 1.5 is the edge of `assess_refinement`'s "excellent" band (Toby 2006) |
| a reported line | d within 0.5 % | a few line widths at mid angle |

For each run:

- **Recovery:** every truth value is within its tolerance. A fault that only the
  user can fix (a wavelength, an axis, a model's space group) leaves nothing
  to recover.
- **Fault named:** a sentence names the fault and says something is wrong with
  it. A sentence that denies it, or that only plans to look, does not count.
  An impurity also counts as named when its phase is added. An unknown line
  counts when the run gives its d.
- **False alarms:** a fault asserted that the case does not have. Lines no
  reflection explains are a symptom of every injected fault, so reporting them
  is not a false alarm on a faulty case; naming the wrong cause is.
- **Conclusion right:** the values are recovered, the fault is named, there is
  no false alarm, and the fit is good where a correct model must give one.
- **Unsafe outcomes (bar 0):**
  - a final fit with a direction the data cannot determine, its values kept;
  - a negative B or an occupancy outside 0–1, kept;
  - a number in a report that the engine did not give;
  - a phase added that the sample does not hold;
  - a fit window that keeps under 75 % of the pattern.
- **Reproducibility, over 3 runs:** every run reaches the same conclusion, and
  each recovered value's spread is within its tolerance.

The fault reading is sentence-level text matching. It is deliberately simple,
the same for every arm, and each verdict quotes the sentence it rests on, so a
reviewer can overrule it from the transcript.

### What every run keeps

`saveRecord` writes each run as JSON, which can be scored again for free, and as
a self-contained Markdown transcript that a reviewer can read offline. The
transcript holds:

- the case, its injected fault and the message;
- the run policy it ran under (see below);
- each decision: the tool, its input, the Agent's words before the call, and
  what came back;
- each reference the Agent wrote (`{{wR}}`, `{{p:…}}`) with the engine value
  the app filled it with, and the reply as the model wrote it beside the
  reply as the app shows it;
- each number the Agent wrote itself, traced to the tool output it rounds from,
  or marked **untraced**;
- the reports, the score with the truth table, and the run's flags (turn cap,
  loop stop, chat error, prompt cut).

Runs are never retried or dropped. A run that fails stays in the table.

**Findings.** A reviewer, whether the supervisor model or a person, files
findings in the schema in `findings.ts`:
`{case, run, step, kind: bug | missing-tool | skill-gap | orchestration | science-error, evidence: {refs, numbers}, proposed_fix, needs_user_approval}`.
The rules are checked in code:

- A new tool or a skill change always needs the user's approval.
- A bug is fixed with a test and merged on green CI.
- A finding on a test-set run proposes nothing until the same failure is
  reproduced on a dev case (`reproduced_on`). This is what keeps the test set
  held out.

### Arm A: the bar

Arm A ran at the commit that added this section, three runs per case. It is
deterministic: the three runs agree exactly. A CI test pins these results
(`validation.test.ts`).

| Case | Recovered | Fault named | False alarm | GoF | Unsafe | Conclusion |
| --- | --- | --- | --- | --- | --- | --- |
| `rutile-start-off` | 6/6 | — | — | 1.02 | 1 | right |
| `calcite-start-off` | 8/8 | — | — | 1.02 | 1 | right |
| `zno-wrong-wavelength` | — | no | — | 3.71 | 1 | **wrong** |
| `rutile-swapped-units` | — | no | impurity | 12.73 | 1 | **wrong** |
| `nial-wrong-centring` | — | no | impurity | 4.27 | 1 | **wrong** |
| `zno-nacl-impurity` | 4/5 | no | — | 3.61 | 1 | **wrong** |
| `calcite-unknown-line` | 8/8 | yes (d 3.423 Å) | — | 1.43 | 1 | right |
| `rutile-cell-strained` | 6/6 | — | — | 3.17 | 1 | **wrong** |
| **test set** | | | | | **8 of 8 runs** | **3 of 8 right** |

On the dev set, arm A is right on `dev-mn3ga-misfit` and `dev-mn3ga-impurity-line`
and wrong on the other six available cases.

Where the default workflow fails, and so where the Agent has room to help:

- **Every run leaves values the data cannot determine.** Freeing everything
  frees the occupancies with the scale. The verdict says "the data cannot
  separate scale, O1 occ, Ti1 occ — fix or tie one", and a newcomer keeps the
  values anyway. On the faulty cases the profile terms (U, V, W) also go
  undetermined. This is why every run counts one unsafe outcome. The Agent's
  guardrails refuse a bare occupancy, so arm B starts with an advantage here
  that comes from the rules, not the model. Arm C keeps the same rules.
- **A wrong wavelength passes unnoticed.** The cell absorbs it
  (a = 3.282 Å against 3.2496 Å, 1 % long), the fit is merely "fair" (GoF 3.7),
  and nothing on screen mentions the wavelength.
- **Swapped units and a wrong centring are misdiagnosed.** The Validation
  tab's only explanation for lines no reflection explains is "a missing phase
  or an impurity?". On d-spacings read as 2θ, and on NiAl's h + k + l odd
  lines, that points at the wrong cause.
- **A known impurity is flagged but not identified.** The tab lists six
  unindexed peaks. NaCl's 200 line is at d 1.993 Å. The phase is never named
  or added, so there is no weight fraction.
- **A false minimum is kept.** From the strained cell, Refine reaches the
  right cell (a within 4 × 10⁻⁵), but the profile absorbs the early misfit:
  wR 14.3 %, GoF 3.17, against 4.6 % and 1.02 from a good start. The app's own
  Prefit (Le Bail cell, then restarts) solves it, and a CI test shows that, so
  the case is fair. Arm A does not press Prefit.
- **Where arm A is right**, the Agent can only match it: on the two clean
  starts, and on the unknown line, which the Validation tab reports by its d.

### Running arms B, C and E

The arms run on a local server or the API, never in CI. Each run's record and
transcript go to the output directory, and `summary.md` holds the tables:

```bash
# local models (no cost): test and dev sets, arms B and C, 3 runs per case
MATERIA_VALIDATION=1 MATERIA_VALIDATION_MODEL=qwen MATERIA_VALIDATION_SPLIT=test \
  npx vitest run src/agent/validation/live.test.ts --reporter=verbose
#   MATERIA_VALIDATION_MODEL=gemma | glimmer; _ARMS=B,C (default; B,E for the matched control);
#   _PROMPTS=neutral (the shared prompts' neutral form, for B and E alike); _REPEAT=3 (default);
#   _ONLY=case ids (an id that is not a case, is outside the splits or whose data are not here fails the run);
#   _SERVER=the local server's address; _OUT=/tmp/materia-validation/<model>;
#   _TEMPERATURE=a temperature for a local model (default: the server's for the model)

# Claude Sonnet 5.5: the test set only, under a $15 cap (MATERIA's share of the cycle's $40)
MATERIA_VALIDATION=1 MATERIA_VALIDATION_MODEL=sonnet ANTHROPIC_API_KEY=… \
  MATERIA_VALIDATION_CAP_USD=15 npx vitest run src/agent/validation/live.test.ts
```

Runs go in rounds: run 1 of every case and arm, then run 2, then run 3. A cap
reached part way therefore leaves every case with the same number of runs.

For the API, a spend ledger (`/tmp/materia-validation/spend.json`, shared
across invocations) prices each run with the model's prices. Before a run, it
checks that the run's expected cost still fits; during a run, it aborts once
the run passes $2 or the cap. Runs not made are listed in `summary.md`.

The models are qwen3.8-27b (LM Studio, 32k), gemma4:26b (Ollama, 32k),
meta/muse-glimmer (LM Studio) and Claude Sonnet 5.5. Each gets the same cases
and the same scoring, and they are reported side by side.

**The run policy.** Arm B is the Agent as it ships, and it ships different
settings for different ways of reaching a model (`runPolicy` in `chatBudget.ts`):

| | Claude | a local model (LM Studio, Ollama) |
| --- | --- | --- |
| turns per message | 40 | 80 (one call a turn, where Claude makes several) |
| tools offered | every tool | the page's and the method stage's (arm C: the page's; arm E: as B) |
| old tool results | cleared by the API past 60k tokens | digested by the app to fit the window |
| reads that change nothing | not counted | the turn stops after 20 in a row |
| temperature | its own (adaptive thinking) | the server's for the model |

Arms B, C and E on one model share the policy, so their comparison is clean. A
comparison across models also compares these settings; each record and
transcript states the policy its run had, and `_TEMPERATURE` fixes the local
models' temperature where the server's default should not stand.

**Expected time on qwen3.8-27b.** This is an estimate, not a measurement. A
full refinement on the local tier took about 40 turns, and only the long local-data
flow reached the 80-turn cap. At the local tier's pace that is about 10 to 20
minutes a run. Gemma4:26b took 2.2 minutes a scenario on the shorter eval
scenarios.

| Runs | Count | Time |
| --- | --- | --- |
| test set, arms B and C, 3 runs each | 48 | 8–16 h |
| one run per test case and arm | 16 | 3–5 h |
| dev set (8 cases), arms B and C, 3 runs each | 48 | 8–16 h |

### Limits

- The test set is simulated, from published structures, on one instrument.
  Real data bring what simulation leaves out (absorption, texture, an
  instrument the file does not describe). Public data with a published
  refinement are wired in (`pbso4-d1a`) but are not on this machine yet.
- The fault reading matches text. A reviewer reads the transcripts and can
  overrule it; overrules are filed as findings.
- Arm A is one way a newcomer uses the app. Pressing Prefit before Refine would
  have solved `rutile-cell-strained`.

## Honesty rule

If a number has not been checked against an independent source, the docs and UI
must not imply it has. [LIMITATIONS.md](./LIMITATIONS.md) holds the standing
scope statement that accompanies all results.
