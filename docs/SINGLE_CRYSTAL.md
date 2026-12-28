# Single-crystal refinement

The workbench refines structures against integrated single-crystal Bragg
intensities, with the powder path's engine, symmetry constraints and scattering
tables. Only the observable and its corrections differ.

Summary: [LIMITATIONS.md](./LIMITATIONS.md#single-crystal). Evidence:
[VALIDATION.md](./VALIDATION.md). Work order: M7 in [ROADMAP.md](./ROADMAP.md).
The page: [USER_GUIDE.md](./USER_GUIDE.md#6-single-crystal-refinement).

Status legend: ✅ done · 🚧 in progress · ⬜ not started

## 1. Design logic: one engine, one constraint layer

The constraint layer reduces a special-position atom to its symmetry-allowed
modes once, and both data types use that reduction ([ROADMAP.md](./ROADMAP.md)
§1).

| Concern | Shared function | Powder caller | Single-crystal caller |
| --- | --- | --- | --- |
| Cell parameters | `independentCellParameters` | `buildStructureRefinement` | none: fixed input |
| Position modes | `allowedPositionShifts` | `buildStructureRefinement` | `buildSingleCrystalSpec` |
| Anisotropic ADP modes | `allowedAnisotropicAdpModes` | `buildStructureRefinement` | `buildSingleCrystalSpec` |

Both paths then apply parameters with
[`applyParameters`](../src/core/workflow/apply.ts) and solve with the one
[`refine`](../src/core/refinement/engine.ts) engine.

### Units and conventions

| Item | Convention |
| --- | --- |
| Intensity | F², not \|F\|, as in SHELX HKLF 4, `.fcf` LIST 4, GSAS-II Fo² and powder integrated intensities |
| Scale | Multiplies F² (SHELX OSF), like the powder scale |
| ADPs | B in Å², T = exp(−B·s²), s = sinθ/λ; symmetry-adapted U in Å²; kinds and Debye–Waller code shared with powder |
| Angles | Degrees in the UI and report; radians inside |

- **Freeing.** Scale and extinction start free; positions and ADPs start fixed.
  `guidedSingleCrystalParams` frees positions, the torsions of riding CH₃ and OH groups
  and ADPs. With such a torsion `singleCrystalFit` fits twice: the torsions held
  until the positions have settled, then free with them. Occupancy rows
  are optional and off by default.
- **Fixed cell.** Intensities carry no peak positions, and the cell's weak
  effect on |F|² correlates with scale and ADPs, so the cell comes from indexing.
  SHELXL only propagates the `CELL`/`ZERR` esds; Jana, FullProf and GSAS-II
  refine cells only with a powder profile.

## 2. Capabilities

### 2.1 Reflection data and merging

**Supported**
- Laue-class equivalence (rotations closed under Friedel inversion), exact for
  non-anomalous |F|².
- `mergeEquivalents` keeps one reflection per class: the 1/σ²-weighted mean, with
  σ the larger of the propagated error and the sample scatter
  ([merge.ts](../src/core/diffraction/merge.ts)).
- A SHELX file in batches has a scale for each after the first, held at 1
  on load and refined once freed: equivalents
  merge within a batch only, and R_int, the redundancy and the count by batch compare
  measurements of one batch. A time-of-flight file's runs come on one scale and are
  compared together.
- R_int = Σ|Iᵢ − Ī| / Σ|Iᵢ| over classes of two or more, R_sigma = Σσ(Ī) / ΣĪ,
  and redundancy. The page reports them from the measurement as loaded, and
  refines it unmerged, or merged as SHELXL's MERG 2 (`merge_equivalents`, the
  page's merge switch): each family averaged as above, the Friedel opposites
  kept apart in a non-centrosymmetric group (the point group's rotations
  only: their difference is the anomalous signal), the systematic absences
  left out. On 1b, 13109 measurements merge to the 2482 reflections SHELXL
  refined, their σ as SHELXL's (median ratio 1.000 in every bin of Fo²/σ)
  ([sc1b.test.ts](../src/core/workflow/sc1b.test.ts)). For a
  non-centrosymmetric group the statistics also give R_int with the Friedel
  mates apart, as SHELXL reports it (1b: 2.93 %, SHELXL's figure; 3.04 % in
  the Laue class, the excess the anomalous signal).
- Checked on P-1 Friedel pairs, the 48 m-3m rotations, R_int of 0 and 0.10, and
  a {200} family ([merge.test.ts](../src/core/diffraction/merge.test.ts)).
- Completeness against the unique set the space group allows to d_min, by
  resolution shell, counting only the allowed reflections measured
  ([singleCrystalValidation.ts](../src/core/diagnostics/singleCrystalValidation.ts));
  the Friedel pairs, the forbidden reflections measured (each as a fraction of
  the allowed intensity at its d) and ⟨|E² − 1|⟩ with the ε factor, reported
  as no test for fewer than six independent sites or mostly special ones
  ([reflectionStatistics.ts](../src/core/diagnostics/reflectionStatistics.ts)).

- **Satellites** (indices further than 0.001 from whole numbers,
  [satellites.ts](../src/core/diffraction/satellites.ts)) have F = 0 in the nuclear
  kernel. Without a magnetic model they are left out of everything the page fits
  and counts, a batch of them alone with its scale; with one they are fitted. The
  tolerance is on the index: an index from a rounded cell transformation that is
  further off (33 × 0.3333 = 10.9989) is read as a satellite, and the count of
  satellites the page gives shows it.
  **A CIF reflection loop (`.fcf`) with an index further than 0.001 from a whole
  number is refused**: such an index is also what a missing column gives. Load
  satellites as a plain h k l list, or as a FullProf `.int` with its k vectors.

### 2.2 File input and output

**Supported**
- FullProf `.int` (`ABS(Irf) = 4`), read at its declared Fortran widths
  ([fullprofInt.ts](../src/parsers/fullprofInt.ts)). A `4i…` format marks the
  k-vector variant, whose satellites H + k_nv carry a `kIndex`; the page places
  them at H + k, or, in the magnetic partner, lists them about one k (a row at −k
  as its Friedel opposite; a second k is refused).
- A `.int` that lists F (`Itypdata` 1, FullProf manual) is read as F², σ(F²) =
  2·max(|F|, σ)·σ ([squaredF.ts](../src/core/diffraction/squaredF.ts)); a `.fcf`
  loop of F has the same rule. A negative F is the negative intensity −F². A list
  with a negative F below −5σ(F²) (F < −10σ(F)), or with one that has no σ, is
  refused: its minus signs are phases, or cannot be told from them. So is a list
  with more than 40 % of its F negative (phase signs are about half); above 30 %
  the page and MCP warn. The σ(F²) of a
  weak F is rebuilt from σ(F) and may be off, which the page says. Refused by name: `Ipow` 2 (powder sums Σ j·Lp·F²),
  an overlapped row of twinned data (`Ipow` 1, Gobs < 0), any other flag.
- The writer splits fractional indices into fundamental + k (k = 0 is listed too),
  24 vectors at most, and never rounds one. A dataset read from a `.int` with a k
  list keeps it (`kVectors`), and every writer gives it back, in the file's order;
  a magnetic file's fundamentals are written about their one k (`propagation`).
- The reader tells line 3 from a reflection by its numbers (three at most), refuses
  a field left empty (`1.5,,1,0`) and what Fortran does not read as a number
  (`0x1`), maps `-0` to 0, logs bad rows by line, and throws in strict mode.
  The writer round-trips its own files byte-for-byte, sizes its columns so that F²
  and σ read back as given to four significant figures of σ (of F² itself in a row
  without σ), and refuses by name what does not fit (an exponent, a number that is
  none).
- Loaders drop a nuclear `0 0 0` row as the forward beam, but keep a magnetic
  one as the satellite at k.
- A `<name>_mag.*` file loaded beside a nuclear set becomes its partner; the
  `.int` export writes the pair back.
- SHELX-style `h k l I [σ]` lists ([hkl.ts](../src/parsers/hkl.ts)) and GSAS-II
  reflection lists filtered to the loaded cell.
- The SNS TOPAZ time-of-flight file (`3I4,2F8.2,I4,2F8.5,2I7,F7.4,I4,F9.5,F9.4,2F7.2`):
  per reflection F², σ, the run, its own wavelength, path length,
  transmission and 2θ ([snsTofHkl.ts](../src/parsers/snsTofHkl.ts)). Its first
  32 columns are HKLF 4, so it is recognized by its columns (λ = 2d·sinθ row
  by row) before the SHELX reader.
- SHELX **HKLF 4** fixed-column files (`3I4,2F8,I4` → h k l F² σ batch), with a
  whitespace fallback for hand-edited files and the `0 0 0` terminator honoured,
  and `.fcf` / CIF reflection loops (LIST 4 F², and LIST 6 F squared with σ
  propagated) whose column order comes from the loop header
  ([shelxHkl.ts](../src/parsers/shelxHkl.ts)).
  In a file with batches every reflection has its number; a blank or a 0 is
  batch 1, as SHELXL resets it.
- `loadReflectionDataset` routes by content: a `.fcf` by its CIF reflection loop,
  a `.hkl` by extension, everything else to the free-form reader. The split is
  not cosmetic — whitespace-splitting an HKLF 4 row reads σ as the intensity once
  F² ≥ 10000.00 fills its `F8.2` field, and taking `.fcf` columns positionally
  reads LIST 4's F²calc as the observation
  ([loadData.test.ts](../src/app/loadData.test.ts)).

**Approximate**
- No golden covers the k-vector header, which follows the FullProf manual and
  one HB-3A MnWO₄ file; verify an export in FullProf. Real files use the
  supercell merge (§2.5).
- SHELX lists carry no probe or λ and load as neutron at 1.54 Å; the page's
  probe toggle and λ box (the Agent's `set_radiation`) set them. λ enters the
  extinction y. A `.fcf` with calculated columns is marked a refinement's
  listing (`origin`): each reflection once, on that refinement's scale, the
  absences left out, and in LIST 4 its extinction divided out.
- A CIF that carries SHELXL's `.hkl` (`_shelx_hkl_file`) loads it as the
  measurement (HKLF 4), at the radiation and wavelength the CIF names.

**Not yet**
- Placing k-header satellites at H + k: no refinement reads `kIndex`.

### 2.3 Corrections and agreement

**Supported**
([singleCrystalFactors.ts](../src/core/diffraction/singleCrystalFactors.ts))

| Quantity | Formula |
| --- | --- |
| Intensity | Fc² = k·k_b·y·\|F\|²: the file's Fo² are corrected for Lorentz, polarization and absorption in data reduction, as SHELXL, Jana, FullProf and GSAS-II take them. With twin laws, Fc² = k·k_b·Σ_m w_m·y_m·\|F(R_m·h)\|², each domain at its fraction (the first at 1 − Σ of the others) and extinguished on its own intensity, as SHELXL's TWIN and BASF |
| Anomalous scattering | X-ray f = f₀(s) + f′ + i·f″ at a tabulated laboratory line (Cr to In Kα, 96 elements), so F(h) and F(−h) differ in a non-centrosymmetric crystal; the inversion twin's fraction is the Flack x |
| Batch scale | k_b, relative to the first batch (1 for it, and without batches) |
| Extinction (SHELXL EXTI, the default) | y = [1 + 0.001·x·F²·λ³/sin2θ]^(−1/2), at the reflection's own λ and 2θ when the file gives them (a TOF Laue file); 1 for TOF without them |
| Extinction (Becker–Coppens, as GSAS-II) | y = [1 + 2p + A·p²/(1 + B·p)]^(−1/2), p = Q·T̄·ψ, Q = c·F²·λ²/V² (c = 10⁷ for neutrons with F² in barns; 7.9406·10⁵ times the polarization ratio for X-rays), T̄ the reflection's path length (cm), ψ = Eg/L (type I; L = sin2θ/λ, or (sinθ/λ)² for TOF Laue) or Es (type II); A, B the Gaussian or Lorentzian mosaic's coefficients in cos2θ |
| SHELX weight (WGHT a b) | w = 1/[σ²(Fo²) + (aP)² + bP], P = [max(Fo², 0) + 2Fc²]/3, re-evaluated at the fit's own Fc² until no parameter moves by 5 % of its esd (SHELXL recomputes it every cycle); a = b = 0 is 1/σ². a and b are on SHELXL's absolute scale: on data at scale k (Fc² = k·\|F\|²) the b term is k·b·P, so SHELXL's numbers apply to a raw measurement as they are |
| Distance restraint (DFIX, SADI) | a row after the data, weight 1/σ²: d − target (DFIX), or each distance's difference from the group's mean (SADI), with analytic derivatives; counted as SHELXL counts them (a SADI of two distances one, of n > 2 n). GooF is over the reflections; the restrained GooF adds the restraints to N |
| Suggested scheme | the a (grid to 0.3) and b ≥ 0 that make GooF 1 overall and flattest, Σ(GooF²_bin − 1)², over ten equal-count bins of Fc² |
| wR2, all reflections | √[Σw(Fo² − Fc²)² / Σw(Fo²)²] |
| R1, Fo² > 2σ (R1 all: no cutoff) | Σ\|\|Fo\| − \|Fc\|\| / Σ\|Fo\| |
| GooF | √[Σw(Fo² − Fc²)² / (N − N_par)] |

- Standardized residuals (Fo² − Fc²)/σ flag outliers. An optional OMIT filter,
  off by default, drops those beyond an adjustable cutoff, initially 6σ, and
  optionally those whose extinction factor y is below a cut (the extinction
  test: does the structure rest on the most extinguished reflections?).
- Single measurements are left out by hand (SHELXL's OMIT h k l) by their
  indices and batch, with a reason, whatever their residual; and the fit can
  be limited to a resolution range (SHELXL's SHEL), for a high-order
  refinement. Both are saved with the project and listed in the report.
- Riding hydrogens (SHELXL's AFIX): an sp² X–H on the external bisector of its
  parent's two neighbours (AFIX 43); a methyl or NH₃ tetrahedral about its
  X–C axis and rotating, the torsion a refined parameter with an exact
  derivative (AFIX 137), a hydroxyl likewise (147); a CH₂ pair in the plane
  bisecting X–C–Y, H–C–H = 122.643° − 0.131612·(X–C–Y) as SHELXL sets it (23);
  a methine opposite its three neighbours (13); any other at its present
  offset (3). X–H is SHELXL's for the measurement's temperature (C–H 0.93 sp²,
  0.96 CH₃, 0.97 CH₂, 0.98 CH at room temperature, +0.01 Å below 253 K and
  +0.02 below 203 K), the present distance, or one given; U_iso = 1.2·U_eq of
  the parent (1.5 for methyl and hydroxyl). A hydrogen the data place (a
  hydride) can refine its position while its U rides (SHELXL's −1.2). A
  riding hydrogen carries no parameter; its ∂F goes to the parent's position
  and U modes and to its neighbours' positions too, through the group's
  turn — exactly, where SHELXL keeps the parent's translation alone
  ([riding.ts](../src/core/crystal/riding.ts)). On 1b, placed from SHELXL's
  heavy atoms, all 20 riding hydrogens land within 0.0001 Å of SHELXL's. On
  X-ray data the anisotropic switch leaves hydrogens isotropic.
- Disorder (SHELXL's PART): a CIF's disorder assembly and group are read and
  written, and no bond joins two alternatives of one disorder. A partial or
  disordered site has an occupancy row; the second alternative's occupancy can
  be one minus the first (SHELXL's 21/−21), and one site's whole ADP held to
  another's (EADP).
- The report's geometry for a molecular structure (one with carbon) is its
  covalent bonds with esds, as SHELXL's `_geom_bond`; for an inorganic one,
  each cation's shell.
- With dipyridyl disulfide's model and SHELXL's WGHT 0.0362 0.7686 on its own
  `.fcf`, wR2 7.78 % and GooF 1.03 for 254 parameters (SHELXL: 7.86 %,
  1.041); the suggested scheme is 0.0324 0.951
  ([singleCrystalWeighting.test.ts](../src/core/workflow/singleCrystalWeighting.test.ts)).
- SHELXL's refinement of 1b (Ga/Al hydride, P2₁2₁2₁; the GSAS-II tutorial's
  CIF with its own measurement) reproduced with the same 142 parameters and 8
  restraints: R1 2.02 % (SHELXL 2.04 %), wR2 4.95 % (5.04 %), GooF 1.010
  (1.044), Flack x 0.437(11) (0.435(15)), the Al share 0.8443(18) (0.844(2))
  ([sc1b.test.ts](../src/core/workflow/sc1b.test.ts)). The esds are 0.72–0.89×
  SHELXL's; a Monte-Carlo of 40 refinements against data simulated at the
  fit's weights scatters as this app's esds say, and on the centrosymmetric
  dipyridyl disulfide the two programs' esds agree to the digit.
- SHELXL's refinement of 3a (Cs(C₅Me₅)·py, P6₁, twinned by
  [[0,1,0],[1,0,0],[0,0,−1]]; its `.ins` and LIST 4 `.fcf`) reproduced: R1
  2.18 % on the 1458 reflections with Fo > 4σ(Fo) and 2.20 % on all 1465
  (SHELXL 2.18 %, 2.20 %), 161 parameters with EXTI the 162nd and the one
  floating-origin restraint, BASF 0.3407 (0.34068), the methyl hydrogens'
  shared U 0.0885 (0.08883) ([sc3a.test.ts](../src/core/workflow/sc3a.test.ts)).
  Its hand is the inverse: Parsons' x 1.08(6) from 432 Bijvoet pairs, and the
  model in P6₅ refines to R1 1.83 %, wR2 4.76 % (5.66 % in P6₁), x −0.08(6).
- Parsons' quotients and the inverted model checked on synthetic twins: a
  crystal with 30 % of the other hand gives x = 0.300 from its quotients
  ([absoluteStructure.test.ts](../src/core/diagnostics/absoluteStructure.test.ts)),
  and an inverted model's images, restraints, riding groups and twin
  fractions map exactly ([inversion.test.ts](../src/core/crystal/inversion.test.ts)).
- Becker–Coppens checked against a line-by-line transcription of GSAS-II's
  `SCExtinction` (type I and II, Gaussian and Lorentzian, TOF, CW and X-ray)
  to 12 digits.
- Checked by hand computations and perfect-fit zeros
  ([singleCrystalFactors.test.ts](../src/core/diffraction/singleCrystalFactors.test.ts)).

**Approximate**
- The suggested scheme bins by Fc² only; SHELXL also weighs the resolution
  shells, so its suggestion can differ in the second digit.

**Not yet**
- Absorption (§2.7); a non-merohedral twin (HKLF 5); more than one
  merohedral law at a time (one law with the inversion, TWIN R −4, is in);
  f′ and f″ at a synchrotron wavelength (only the laboratory lines are
  tabulated).

### 2.4 Refinement assembly

**Supported**
- `buildSingleCrystalSpec` emits scale, optional extinction, a fixed scale per
  batch after the first (`bscale_<b>`), per-site B or U modes, position modes
  bounded to ±0.2 and optional occupancies. It ties shared sites and has no
  cell rows
  ([singleCrystalRefinement.ts](../src/core/workflow/singleCrystalRefinement.ts)).
- The starting scale is the exact linear optimum k = Σ(Fo²·Fc²) / Σ(Fc²)².
- Structure factors come from a kernel over a fixed reflection list
  ([scKernel.ts](../src/core/diffraction/scKernel.ts)): s² and each element's
  amplitude are computed once, the anisotropic factor of an orbit image is read
  with the rotated index, and ∂F for every position mode, U mode, B and
  occupancy comes from the same sums, so every Jacobian column is analytic (the
  scale, batch scales and extinction too). One call with every derivative
  costs about two plain ones: on dipyridyl disulfide (4508 reflections, 253
  parameters) an evaluation takes 96 ms, where it took 835 ms, and the
  anisotropic refinement 16.5 s, where it took 23 minutes. Each column matches
  the central difference to 2·10⁻⁵
  ([singleCrystalAnalyticJacobian.test.ts](../src/core/workflow/singleCrystalAnalyticJacobian.test.ts)).
- The page refines until every shift is below 0.05 esd, up to 50 cycles
  (`SINGLE_CRYSTAL_REFINE_OPTIONS`), the crystallographic criterion: with a
  GooF near 3 a shift of most of an esd changes χ² by less than the engine's
  relative tolerance.
- Switching to anisotropic ADPs seeds each tensor with the refined sphere in
  the cell, U^ij = U·cos(a*_i, a*_j) (U12 = U/2 in a hexagonal cell), so the
  fit starts where the isotropic one ended; U_eq is ⅓ Σ U^ij a*_i a*_j (a_i·a_j)
  ([adp.ts](../src/core/crystal/adp.ts)).
- `refineSingleCrystalMultiStart` (Prefit, Escape min) keeps the best of a
  baseline and perturbed restarts. Kick floors, such as 0.1 in fractional
  coordinates, move modes that sit at 0.
- Rule: run the multi-start before trusting positions, because a mode pinned at
  its bound converges cleanly to a wrong answer with a plausible wR2.
- Checked by scale and displaced-atom recovery (R1, wR2 → ~0) and a
  deterministic escape from a bound trap
  ([singleCrystalRefinement.test.ts](../src/core/workflow/singleCrystalRefinement.test.ts),
  [singleCrystalMultiStart.test.ts](../src/workers/singleCrystalMultiStart.test.ts)).

**Not yet**
- A `refine_single_crystal` MCP tool.

### 2.5 Magnetic single-crystal refinement

**Supported**
- **One scale.** Nuclear and magnetic peaks share one measurement, so the
  magnetic part is on `scale`, with no relative weight. A `magneticScale` row,
  where a caller passes one, takes its place: tied to `scale` it changes
  nothing, free it is a relative weight, and the moments trade with it as √k.
- **Forward model.** I = k·k_b·Σ_m w_m·(y_m·|F_N(R_m·h)|² + |F_M⊥(R_m·h)|²) for
  unpolarized neutrons, with the Halpern–Johnson M⊥Q projection, ⟨j0⟩ and
  p = 2.695 fm/µB. The nuclear part is the nuclear-only fit's (§2.3), at the
  refined positions, ADPs, occupancies, batch scales, twin fractions and
  extinction; the magnetic atoms are the same refined atoms. The weights
  (from the total Fc²) and the restraints are the nuclear-only fit's too.
  Fractional-index rows H + k get no nuclear term
  ([magnetic.ts](../src/core/workflow/magnetic.ts)).
- **Supercell merge.** Both files of a FullProf pair use nuclear-cell indices,
  and each `_mag` row is the fundamental of hkl + k. `mergeToMagneticSupercell`
  maps (h, k, l) to (n₁h, n₂k, n₃l), plus K = (n₁k₁, n₂k₂, n₃k₃) for satellites
  ([magneticSupercell.ts](../src/core/magnetic/magneticSupercell.ts)).
  Here nᵢ ≤ 12 is the denominator of kᵢ, so k = (¼, 0, ¼) gives 4 × 1 × 4.
- **Supercell structure.** `expandStructureToSupercell` replicates every orbit
  in P1, copying positions and occupancies and turning an anisotropic ADP with
  each image, so magnetic ions sit on the nuclear sites. As |F_super(n·hkl)|² = N²·|F_base|², N = n₁n₂n₃, the scale
  becomes k_base/N² for both intensities.
- **The supercell panel is the joint fit in the supercell**
  ([magneticSupercellFit.ts](../src/core/workflow/magneticSupercellFit.ts)): the
  page's nuclear model held, the scale and the moments free. With D = diag(nᵢ),
  SHELXL's x becomes x/N² (its y depends on x·|F|²), a Becker–Coppens parameter
  stays (|F|²/V² does not change), a twin law becomes D·R·D⁻¹, batch scales and
  twin fractions stay, and WGHT's a b become a, b·N². A twin domain whose
  lattice has no point where a satellite was measured adds nothing there.
- Rule: refine merged data only against a supercell structure, or the
  satellites meet spurious nuclear |F|².
- **Modulated moments.** `buildModulatedMomentModel` drives each sublattice's
  replicas from one amplitude in µB, m(L) = m₀·d̂·cos(2πk·L + φ). At k = ¼,
  φ = 0 gives (+, 0, −, 0) and φ = π/4 gives (+, +, −, −).
- **Multi-start.** `refineMagneticSingleCrystalMultiStart` freezes the nuclear
  parameters, searches moments from seeded starts, runs a final LM, fixes the
  ±m sign and reports undetermined directions.
- **Checked by** the intensities of trigonal and monoclinic crystals worked out
  in the base cell with no code of the engine, each term on and all together,
  to 10⁻⁹ of the strongest
  ([magneticSupercellFit.test.ts](../src/core/workflow/magneticSupercellFit.test.ts)),
  and the moment recovered on the page
  ([supercellMoments.test.ts](../src/app/supercellMoments.test.ts)).
  Synthetic k = (½, 0, 0) and k = ¼ supercells are recovered
  deterministically from bad starts
  ([magneticSupercellRefine.test.ts](../src/workers/magneticSupercellRefine.test.ts)).
  Real Eu₃In₂Te₄ data merge row-exactly, and the Eu₃In₂As₄ CIF obeys the N² rule
  ([magneticSupercell.test.ts](../src/core/magnetic/magneticSupercell.test.ts),
  data-gated). Methods: [REFINEMENT_NOTES.md](./REFINEMENT_NOTES.md) §8.

**Approximate**
- The magnetic part has no extinction y; the nuclear part has the nuclear-only
  fit's, from |F_N|² alone.
- The page's R1, wR2 and GooF, and its σ filter, compare with the nuclear part
  alone.
- **In the supercell panel** the extinction, twin fractions and batch scales
  are held at the page's values, and every reflection of the nuclear file is
  used: the page's omitted measurements, resolution range and σ filter do not
  apply. A satellite in a batch the nuclear file does not have is on the first
  batch's scale.
- `merge_magnetic_supercell` (MCP) gives the merged reflections alone: a caller's
  extinction, twin laws and weighting scheme have to be carried over by hand
  (the rules are above).
- **One k-domain is assumed.** With several (the arms of the star of k, each in
  part of the crystal), or with a twin that is not on the page, each satellite
  comes from part of the crystal and the moment reads low: by √⅓ for three equal
  domains. A twin on the page is accounted for, also one that turns k away.
- The panel's real-data run is a smoke test, not a check of moment accuracy.

**Not yet**
- The merge for an incommensurate or non-axis-diagonal k; mCIF export from this
  page.

### 2.6 The page

**Supported**
([SingleCrystalWorkbench.tsx](../src/app/SingleCrystalWorkbench.tsx); what
its controls and fits do is in
[singleCrystalPage.ts](../src/app/singleCrystalPage.ts), which the Agent's
test pages run too)
- The supercell panel merges, expands and fits modulated moments as in §2.5, on
  the nuclear model as refined, without changing the loaded structure. The
  magnetic-symmetry panel fits moments to the loaded set, nuclear model fixed.
- Projects save the datasets, probe and wavelength, parameters, magnetic model,
  OMIT filter and omitted measurements, extinction model, resolution range,
  riding hydrogens, weighting scheme, twin law, restraints, the ADP model,
  the hand, whether the equivalents are merged, and supercell-panel inputs,
  but not the panel's result.

### 2.7 Next

**Next**, in the M7 order of [ROADMAP.md](./ROADMAP.md):
1. ✅ Completeness against a generated theoretical unique set.
2. ✅ Twinning (TWIN/BASF, one law at a time or a law with the inversion,
   TWIN R −4; batch scales are in), and anomalous dispersion with f′, f″ and
   the Friedel pairs apart for the absolute structure (the Flack x, refined
   and by Parsons' quotients; the model inverted to the other hand).
3. ✅ Iterative WGHT reweighting on Fc² in the fit, and SHELXL's suggested scheme.
4. 🚧 Absorption correction: core built (§3); UI, agent tool and multi-scan open.
5. ✅ Validation gate: reproduce a published SHELXL or GSAS-II F² refinement on
   a real HKL file, within tolerance (1b, §2.3).

## 3. Forward plan: absorption correction

The goal is a WinGX-class tool (ABSPACK, SORTAV, face-indexed) that goes
further: one model for every method, driven by shape or redundancy, with errors
propagated into the merged σ.

The correction is A* = 1/T, where T is the transmission over the crystal
volume V:

    T = (1/V) ∫ exp[−μ(r_in + r_out)] dV

μ is the linear absorption coefficient; r_in and r_out are the incident and
diffracted path lengths. `transmissionFactor` computes T, called A in the code.

### 3.1 μ from composition

Status: 🚧 neutron μ(λ) built; X-ray mass-attenuation table not built.

- Neutron μ comes from the cell contents, with a per-element breakdown
  ([neutronAbsorption.ts](../src/core/scattering/neutronAbsorption.ts)):

      μ [cm⁻¹] = Σⱼ Nⱼ·[σ_abs,j·(λ / 1.798 Å) + σ_coh,j + σ_inc,j] [barn] / V [Å³]

  Nⱼ sums multiplicity × occupancy for element j. Absorption follows 1/v;
  divide by 10 for mm⁻¹.
- A warning flags resonance absorbers such as Eu when λ is over 5 % from
  1.798 Å.
- Plan: X-ray μ from μ/ρ tables in `core/scattering/`; report μ, μ·r̄ and a
  suggested method.

### 3.2 Shape-based numerical integration

Status: 🚧 core built; adaptive grid, diffractometer geometry and UI not built.

- Built, in [core/absorption/](../src/core/absorption/):
  - convex habits from faces {hkl, distance} or point-group forms;
  - Gauss–Legendre quadrature over the bounding box, 24 points per axis by
    default;
  - orientation from matched face normals (Davenport's q-method), and automatic
    face indexing.
- WinGX check on the Eu₃In₂Te₄ rod at 1.0 Å: Pearson r ≈ 0.99 (gate 0.95)
  with a fitted μ, because Eu's 1/v μ over-absorbs. Beam directions come from
  the `.int` direction cosines
  ([eu324Absorption.test.ts](../src/core/absorption/eu324Absorption.test.ts)).
- Plans:
  - triangulated integration (Busing–Levy / de Meulenaer–Tompa) for awkward,
    strongly absorbing habits;
  - an adaptive grid refined until A* converges, not the fixed 8 × 8 × 8;
  - exact r_in and r_out from φ, χ, ω or an orientation matrix.

### 3.3 Simple-shape closed forms

Status: ⬜ not built.

- Spherical A*(μR, θ) from the International Tables C values, and the powder
  `cylinderAbsorption` (`diffraction/intensity.ts`) extended to single-crystal
  geometry. They serve ground spheres and needles, and cross-check 3.2.

### 3.4 Empirical multi-scan correction

Status: ⬜ not built.

- A transmission surface A*(θ_in, φ_in, θ_out, φ_out) in real symmetric
  harmonics, fit with per-batch scales (the SADABS model) by minimizing R_int
  through `mergeEquivalents`. It reports Tmax/Tmin and flags outliers by
  standardized residual.
- Added to the analytical correction, it would absorb beam inhomogeneity and
  mount absorption; most tools force a choice.
- It needs batch numbers on loaded reflections (§2.2).

### 3.5 Integration and interface

Status: ⬜ not built.

- A correction multiplies iObs by a per-reflection A* before merging, with σ
  propagated, so R_int measures its quality.
- One panel picks the method by regime (small μr̄: none or sphere; good faces:
  face-indexed; high redundancy: multi-scan). It shows Tmax/Tmin, R_int before
  and after, and the surface.
- Agent tool: `correct_absorption(reflections, {method, crystal|faces|μ})` →
  corrected reflections, Tmax/Tmin and ΔR_int, composing with
  `parse_single_crystal_data` and a planned `refine_single_crystal`.

### Sequencing

**Next**, in the planned order, each with a golden test:
1. 🚧 μ from composition (3.1).
2. ⬜ Closed forms (3.3), cheap and a check on μ; golden: International Tables C.
3. 🚧 Face-indexed integration (3.2); golden: WinGX.
4. ⬜ Multi-scan with batch scaling (3.4); golden: an R_int drop.
5. ⬜ Combined analytical and empirical correction (3.5).

## 4. References

- G. M. Sheldrick, *Acta Cryst.* **A64** (2008) 112–122,
  doi:[10.1107/S0108767307043930](https://doi.org/10.1107/S0108767307043930);
  *Acta Cryst.* **C71** (2015) 3–8,
  doi:[10.1107/S2053229614024218](https://doi.org/10.1107/S2053229614024218) —
  SHELX F² refinement, HKLF/FCF formats, EXTI, WGHT.
- R. H. Blessing, *Acta Cryst.* **A51** (1995) 33–38,
  doi:[10.1107/S0108767394005726](https://doi.org/10.1107/S0108767394005726) —
  data reduction, R_int, empirical absorption (SORTAV).
- L. J. Farrugia, *J. Appl. Cryst.* **32** (1999) 837–838,
  doi:[10.1107/S0021889899006020](https://doi.org/10.1107/S0021889899006020);
  *J. Appl. Cryst.* **45** (2012) 849–854,
  doi:[10.1107/S0021889812029111](https://doi.org/10.1107/S0021889812029111) —
  WinGX.
- P. Coppens, L. Leiserowitz & D. Rabinovich, *Acta Cryst.* **18** (1965)
  1035–1038, doi:[10.1107/S0365110X65002487](https://doi.org/10.1107/S0365110X65002487)
  — analytical (Gaussian-grid) absorption, the primary source; also in
  *Crystallographic Computing* (Munksgaard, 1970).
- W. R. Busing & H. A. Levy, *Acta Cryst.* **10** (1957) 180–182,
  doi:[10.1107/S0365110X57000584](https://doi.org/10.1107/S0365110X57000584).
- S. Parsons, H. D. Flack & T. Wagner, *Acta Cryst.* **B69** (2013) 249–259,
  doi:[10.1107/S2052519213010014](https://doi.org/10.1107/S2052519213010014) —
  absolute-structure determination (intensity quotients).
- *International Tables for Crystallography* Vol. C — mass-absorption
  coefficients, spherical and cylindrical A* tables, Laue classes.
