/**
 * The shared prompts in their neutral form: a research setting for the
 * validation's matched comparison (docs/VALIDATION.md, "Arm E"), set the same
 * way in both arms B and E (ChatConfig `neutralPrompts`), off in the app.
 *
 * The prompts both arms read — the system prompt, the skill index and the
 * tool descriptions — carry advice the written method also gives: the order
 * of the work, when to use a tool, how to read a residual, what to report.
 * B against E then measures the method's text only where that advice is gone
 * from both. Under this setting each passage below replaces arm B's; what a
 * tool does, takes and returns, when it refuses and when it asks the user stay.
 * The checks are not prompts and are left as they ship: the refusals of the
 * firm rules, the correlation guard and the gates, and what the read tools
 * answer (assess_refinement, suggest_next_steps, diagnose_fit, …). So are the
 * mode lines (the approval policy), and the skills other than a method, which
 * both arms read alike with read_skill.
 *
 * The system prompt's lines have their neutral form beside the others in
 * systemPrompt.ts (ROLE, `neutral`).
 *
 * Which passages count, and their words, are a scientific decision: chosen
 * and approved by the user on 2026-12-17.
 * 2026-12-19, with #253: the `asymmetryDomain` sentences were added to diagnose_fit and refine as what the tools return; decided by the hub on the owner's delegation, for the owner's review.
 */

/** The skill index's entry for a skill whose description states its method's order or rules. */
export const NEUTRAL_SKILL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "my-rietveld-workflow":
    "The user's powder Rietveld refinement method for MATERIA. Use it whenever the user asks to refine a loaded powder pattern, or to decide what to refine next on one. NOT for single-crystal refinement or structure solution.",
  "symmetry-review":
    "Deciding whether the data ask for a lower space group on the powder page. Use it when the user asks whether the symmetry is right, when review_symmetry finds intensity at forbidden reflections, or when someone proposes lowering the symmetry.",
  "magnetic-analysis":
    "The powder magnetic structure workflow in MATERIA: the propagation vector, the magnetic space groups and the moments. Use it whenever the user asks for the magnetic structure. Drives the powder page's magnetic analysis step. NOT for the magnetic PDF (mPDF). A first draft, not yet confirmed as the user's own method.",
  "pdf-workflow":
    "The user's real-space (small-box) refinement of a reduced pair distribution function G(r) in MATERIA, on the PDF page. Use it when the user asks to refine a PDF / G(r) dataset, or whether the local structure differs from the average one. NOT for Rietveld, magnetic PDF (mPDF) or big-box (RMC) modelling.",
};

/** A tool's description, and any of its inputs' descriptions, in the neutral form. */
export interface NeutralTool {
  readonly description: string;
  /** Top-level input descriptions, by input name. */
  readonly inputs?: Readonly<Record<string, string>>;
}

export const NEUTRAL_TOOLS: Readonly<Record<string, NeutralTool>> = {
  check_fit_range: {
    description:
      "Powder page only. Reads the data's two ends and proposes where the fit window should start and stop. Returns each end's verdict with the evidence, the counting σ at the ends, and `proposed` (the window, in the data's unit and in d) — apply it with set_fit_range, which asks the user. It never changes the window itself.",
  },
  check_cell_symmetry: {
    description:
      "Powder page only. Checks the loaded cell and space group against the data: a Le Bail fit refines the cell from peak positions alone, then reports leftover peaks no reflection can index (`unindexedPeaks`), small bumps on a strong line's flank (`shoulders`) and forbidden reflections showing intensity (`absences.violated`). `reading` says which of these applies and what to do. Never blocks a refinement. Uses the loaded phases, data, instrument and fit window; the other phases count as known impurities. Cannot catch a too-large cell. Takes several seconds.",
  },
  find_unexplained_peaks: {
    description:
      "Powder page only. Peaks in the residual (obs − calc) of the curves on screen that sit on no reflection of any phase (`unexplained`, `count`); residual on or beside a known reflection is listed apart as `misfits`. Marks the unexplained peaks on the plot for the user (▽ with a guide line, listed under it, cleared at the next refinement; pass showMisfits to mark the misfits too) — so call it when the user asks to see or show the unexplained peaks.",
  },
  review_symmetry: {
    description:
      "Powder page only. Reads the refined residual at the reflections the space group forbids. Lists the forbidden reflections that still carry intensity, the subgroups of the same lattice that allow them (smallest index first, with their domain counts), and in a centred group those that drop a centring vector. Refuses, naming the stages left, until the method's required stages are done and a refinement has converged. The result is a proposal for the user: a lower group is a new model (its CIF).",
  },
  diagnose_fit: {
    description:
      "Powder page only. Reads the fit on screen cause by cause, each with the share of χ² it carries and what to do: the background, unexplained peaks, peak positions, asymmetry, peak width and shape, intensity against angle, texture, and what is left for the structure. Also the background-subtracted Rwp′, the Durbin–Watson statistic, χ² by d shell, and the reflections that carry the most χ². With the axial asymmetry on, `asymmetryDomain` says in one line how many peaks inside the fit window lie outside the range the asymmetric peak is accurate in (2θ < 90°, a tail up to 256 peak widths long, S/L and H/L ≤ 0.2, tan 2θ ≥ S/L + H/L; above 90° no tail is drawn); refine gives the same line, and it is absent when there are none. It reads the curves on screen, refined or not.",
  },
  set_corrections: {
    description:
      "Powder page only. Switch sample and geometry corrections on or off, as the profile group's corrections boxes do: `asymmetry` (Finger–Cox–Jephcoat axial divergence, S/L and H/L; constant wavelength), `preferredOrientation` (March–Dollase along a reciprocal-lattice direction [h, k, l]; null turns it off), and `peak` — the set of displacement (flat plate, Δ2θ ∝ cosθ), transparency (flat plate, ∝ sin2θ), absorption (Debye–Scherrer μR, capillary), roughness (Suortti, flat-plate X-ray). Their rows come in fixed; set_free frees them.",
  },
  add_antisite: {
    description:
      "Powder page only. Let two sites of different elements exchange their atoms: site B's element is added on site A and A's on B, at occupancy 0, each sharing its host's position and ADP (each site's occupancies then sum to its total by the shared-site constraint), with hold composition switched on — so the exchange refines as one fraction while the formula stays. To refine it, free the occupancies of both sites (set_free with the occ_ ids; each site's added one follows its host and is skipped). Always asks the user.",
  },
  tie_parameters: {
    description:
      "Powder and single-crystal pages. Constrain parameters to one refined value: `equal` (ids or globs, the leader first) makes every other row take the leader's value and follow it, so only the leader refines; `release` undoes a tie (the row comes back fixed at its current value). For ADPs (B, or U on the single-crystal page) and occupancies. A disorder (single-crystal page: the alternatives of one site, SHELXL's PART 1 and PART 2; get_state lists them): `complement` [A, B] makes B's occupancy 1 − A's (SHELXL's 21 and −21), so the split refines as one fraction — free A's occ_ row after it; `adp` [A, B] gives B the ADP of A, every U (or B) row (SHELXL's EADP). set_free skips tied rows.",
  },
  apply_adp_proposal: {
    description:
      "Powder page only. For a B the last fit left on its lower bound (0), apply one of the app's ranked options (get_state's bAtZero) by its id: \"tie:<row>\" — a same-element site, or another cation of the same coordination (with a caution) — or \"start\", the starting structure's B as it stands. No partner or value outside that list; a cross-element tie needs `reason`. Asking first, the card shows the user every option with yours preselected; they may pick another or decline. In auto mode yours applies, recorded as yours (result, History, notice, report) with the options not taken. Undo: tie_parameters `release`, set_free or go_to_step.",
  },
  set_instrument_constants: {
    description:
      "Powder page, constant-wavelength X-ray only. The constants a fit cannot determine: the polarization fraction P of the Lorentz-polarization factor, (1−P)·cos²2θ + P (0.5 an unpolarized tube; ≈ 0.56 Cu Kα with a graphite monochromator; ≈ 0.9–0.95 a synchrotron), and a tube's Kα₂/Kα₁ intensity ratio (≈ 0.5). Neither is refined. Always asks the user. Clears the last result.",
  },
  add_known_phase: {
    description:
      "Powder page only. Add one of identify_peaks' library phases (the sample environment, holders, line standards, and the synthesis impurities in its library) to the model as a further phase, with the library's room-temperature cell and positions and B ≈ 0.5 Å². Its scale and cell are rows like the others' (set_free frees them). A phase outside the library needs the user's CIF (Add CIF…). Always asks the user.",
  },
  write_report: {
    description:
      "Write the analysis report and open it for the user, who can save it as HTML, Markdown or PDF, with the CIF. It holds what the page's own report holds — the data and the model, the fit figure, the refined structure with esds, every parameter, the agreement factors and the diagnostics — and the analysis as you ran it: the History's steps on the path to the result (what each refinement freed, and the method stage that is the reason), the method's checklist, the engine's checks (convergence, agreement, correlations, bounds, residual peaks, serial correlation, bond valences, the cell check and symmetry review) with the issues left open, the Bayesian check if you ran sample_posterior on this refinement, and your notes. Every number in it comes from the engine and the History. You write only `summary`, your own account, which the report labels as yours; it leads the report, and the steps, every check, every parameter and the software follow in a collapsed appendix. Quote the engine's numbers by reference ({{wR2}}, {{Rwp}}, {{verdict}}, {{p:ID}}; get_state lists them): the app fills them in from the engine, and refuses a reference that names nothing the page has. Any decimal number you type yourself is checked against the numbers the report computed: one that matches none is underlined in the report and listed in the answer — correct it (get_state, structure_table) and call again, or leave it out. Call it when the analysis is done, or when the user asks for the report.",
    inputs: {
      summary:
        "Your account, in plain prose. The engine's numbers by reference ({{wR2}}, {{p:ID}}); any other number exactly as the tools gave it (or rounded from it); add none of your own.",
    },
  },
  refine: {
    description:
      "Run the refinement of the free parameters, as the Refine button does, and wait for it. mode \"thorough\" is the Prefit / Escape-minimum button instead: with no fit yet, a multi-start search (on powder, after a Le Bail cell pre-fit); after a fit, a light multi-start nudge out of a local minimum. Correlated parameters are never refined together: before it runs (and before the user is asked), it measures the free set at the current values, and refuses when two free parameters correlate at |ρ| ≥ 0.95 or the data cannot determine a combination of them, naming them with the physical reason; fix one of each pair with set_free. Returns the outcome (status; wR and GoF on powder, Rw on PDF; iterations, free count; any pair that correlates at the refined values) and the step it recorded. On powder, `asymmetryDomain`, when present, counts the peaks outside the axial asymmetry's accurate range (diagnose_fit says what that range is).",
  },
  allow_exception: {
    description:
      "Ask the user to lift one of the firm rules for this analysis, when refine refused on it and the user wants to go on regardless: \"bare-occupancy\" (refine an occupancy with no tie), \"instrument-with-thermal\" (refine the instrument's terms — the zero, the peak shape and asymmetry, Qdamp/Qbroad — together with the B values or ADPs), \"instrument-with-positions\" (on the powder page, the instrument's terms together with the atom positions) or \"broadening-alone\" (on the powder page, the microstrain together with the instrument's terms or the B values). Only when the user asks for it, never to get past a refusal. Always shows the user an approval card, even in Auto; only they can approve it. Give their reason in `reason`. Lasts until the data or the phases change.",
  },
  rank_next_parameters: {
    description:
      "Powder page only. Rank the currently FIXED parameter groups by the χ² improvement freeing them is expected to buy (a Gauss–Newton estimate at the current values). Compare `predictedWr` with `wrNow`. A local probe at the current values. Single-phase only.",
  },
  bond_geometry: {
    description:
      "Nearest-neighbour bond lengths (Å) of a phase at the current parameter values, shortest first (at most 40: `atoms` lists only the bonds to the sites named, for a molecule with more), and each cation's bond-valence sum against its oxidation state (oxides and fluorides; the CIF's type symbol gives the state, else the tabulated state closest to the sum is assumed). A riding hydrogen's bond is set by the constraint and carries no esd.",
  },
  write_note: {
    description:
      "Keep one short note in this analysis's record, which is saved with the project: a finding that should outlast this conversation, or a decision the user made and why. get_state lists the notes, so they carry into the next conversation and the next session. One fact per note, a sentence or two; not for narrating progress. An engine number by reference ({{wR}}, {{p:ID}}) is filled in as it stands when the note is written.",
  },
  ask_user: {
    description:
      "Put a question to the user with 2 to 6 answers to click, when the next step is theirs to decide. The drawer shows the question with one button per option; a click sends that option's `message` as the user's next message, exactly as written, and they may answer in their own words instead. Your turn ends with this call: say what the decision rests on in your reply before it, and call nothing after it. Write each `message` as the user would type it, one decision per question. An answer is a request like any other: a change it asks for still goes through its change tool, which asks the user as every change does. Not for asking leave to make a change (call the change tool: it asks them), nor for a choice a tool already shows as buttons (the k-search's k, rank_magnetic_groups's groups, suggest_next_steps's steps). Engine numbers by reference ({{wR}}, {{p:ID}}), as in your replies.",
  },
};
