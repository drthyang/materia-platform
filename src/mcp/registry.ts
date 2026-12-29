/**
 * The single source of truth for the MCP tool surface.
 *
 * Every tool is one entry: name + title + agent-facing description + input
 * schema + pure handler. Everything else derives from this array —
 * `host.ts` serves it in a loop (transport only), `registry.test.ts`
 * enforces the layer contract (completeness, naming, output shapes), and
 * `scripts/gen-tooldoc.mjs` regenerates the tool table in
 * docs/AGENT_TOOLS.md (a test fails if the doc drifts).
 *
 * Layer contract (docs/AGENT_TOOLS.md): a TOOL is one capability — a pure
 * JSON → JSON wrapper over the tested core. No sequencing, no judgment prose,
 * and a handler never calls another handler. Workflow knowledge (what to call
 * next) belongs to the skill layer; descriptions may say what a tool is FOR,
 * not script multi-step procedures.
 */

import { z } from "zod";
import * as tools from "@/mcp/tools";

export interface ToolDefinition {
  /** snake_case tool name, unique across the registry. */
  readonly name: string;
  /** Short human title shown by MCP clients. */
  readonly title: string;
  /** Agent-facing description: what the tool does and when to reach for it. */
  readonly description: string;
  /** Zod raw shape for the tool input (loose for methods-free domain objects). */
  readonly inputSchema: Record<string, z.ZodType>;
  /** The pure handler from tools.ts (JSON in → JSON out, no transport). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly handler: (args: any) => unknown;
  /**
   * Transport hint: the input field that holds a whole file's text. The MCP
   * server (host.ts) then also accepts `path` in its place and reads the file
   * itself; `name` is the field that receives the file's base name.
   */
  readonly fileInput?: { readonly text: string; readonly name?: string };
  /**
   * Transport hint: the tool acts on the `fixed` flags of its `parameters`, so
   * the server also accepts `free` (ids or globs) and sets the flags itself.
   */
  readonly selectsFree?: boolean;
  /**
   * Transport hint: fields that take a whole file as `{ name, text }`. The
   * server also accepts `{ path }` there and reads the file itself.
   */
  readonly fileObjects?: readonly string[];
  /**
   * Transport hint: the tool returns `files` (`{ name, text }[]`), which the
   * server writes into `outDir` when the caller passes one.
   */
  readonly writesFiles?: boolean;
}

// Loose schemas for the (already-validated, methods-free) domain objects: the
// core functions validate by use, and re-declaring StructureModel/PowderPattern
// as Zod would duplicate the source of truth. Primitives are typed precisely.
const anyObj = z.record(z.string(), z.any());
const anyArr = z.array(z.any());
/** `asymmetry` on the tools that build their own rows (tools.ts asymmetryCorrections): the app's rule on a load (app/powderSpec.ts loadedCorrections). */
const ASYMMETRY = "Axial-divergence asymmetry (Finger–Cox–Jephcoat S/L, H/L) on constant-wavelength 2θ data. Left out: on when the instrument gives S/L and H/L (GSAS-II's SH/L, or a GSAS type-3 or type-4 profile), at the file's values, as the app's page loads the same files; off otherwise. true: on, at the file's values, or at S/L = H/L = 0.01 without them (it needs the instrument's U, V, W). false: off.";

const CALCULATED_WEIGHTS = "The user's option, off when left out: set it only when the user asks for it. true: weigh raw counts (whole numbers with no σ, or with σ = √y at every point; refused on other data, with the reason) by the calculated curve, σ² = max(y_calc, 1), instead of the observed counts, σ² = y_obs. With few counts per point the observed counts pull the background and the scale low; the calculated curve does not. The 5σ rule: a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count (a peak the model lacks). Below about 1 count per point the weights are floored at 1, so the fit is close to, not exactly at, the Poisson best fit. It goes into `profile` as `calculatedWeights: true`, and every tool given that profile weighs by it, or refuses it on other data. wR with it on and wR with it off have different weights: do not compare them.";

export const TOOL_REGISTRY: readonly ToolDefinition[] = [
  {
    name: "parse_structure",
    title: "Parse structure (CIF/mCIF)",
    description: "Parse CIF/mCIF text into a StructureModel (cell, sites, space group) and any magnetic model. The entry point: feed its `structure` to build_refinement / interpret_structure. The setting is never guessed: a CIF with no symmetry operations whose symbol or number fits several settings (e.g. \"F d -3 m\", origin choice 1 or 2) is an error listing them — pass the right one as `spaceGroupSetting`. A CIF with no symmetry at all is an error too; pass \"P 1\" only if it lists every atom in the cell (diffpy writes such files). Returns `notes` to tell the user when a type symbol overrides MATERIA's own site item, what value was read for a fraction or a number with a Fortran D exponent, or that a symmetry list with rounded decimal shifts may be counted wrong. They also say which atoms' beta tensors were converted to U and which missing cross terms were read as zero, or as the site's symmetry asks. A missing diagonal term is an error.",
    inputSchema: {
      cif: z.string().describe("CIF or mCIF file text"),
      id: z.string().optional(),
      spaceGroupSetting: z.string().optional().describe("Extended H-M symbol of the setting, e.g. \"F d -3 m:2\" or \"R -3 m:H\", or \"P 1\" for a CIF with no symmetry whose atom list is the whole cell; only used when the CIF lists no symmetry operations"),
    },
    fileInput: { text: "cif" },
    handler: tools.parse_structure,
  },
  {
    name: "parse_powder_data",
    title: "Parse powder pattern",
    description: "Auto-detect and parse powder data (xye/xy/dat/GSAS/FullProf/ILL). Returns the pattern, a summary (points, unit, range, radiation), and how the format was detected (source + confidence). Pass the instrument from parse_instrument so the radiation is right: X-ray or neutron, the wavelength, the polarization, and a lab tube's Kα₂ line. Of a GSAS histogram file with several banks it reads the first unless `bank` names another; the summary gives the bank read and the banks in the file. `summary.rowsLeftOut` counts the rows that gave no point (a field empty, missing or not a number) and lists the first line numbers: tell the user. A file that can be read two ways, such as one whose commas may be decimal commas or separators, is an error that names the line.",
    inputSchema: {
      text: z.string().describe("Powder data file text"),
      filename: z.string().optional(),
      instrument: anyObj.optional().describe("InstrumentParameters from parse_instrument; without it a 2θ pattern reads as neutron at the file's (or a default) wavelength"),
      bank: z.number().int().optional().describe("Bank number of a multi-bank GSAS histogram file (default: the file's first bank)"),
    },
    fileInput: { text: "text", name: "filename" },
    handler: tools.parse_powder_data,
  },
  {
    name: "parse_instrument",
    title: "Parse instrument file",
    description: "Parse an instrument-parameter file (GSAS-II .instprm, classic GSAS .prm, FullProf .irf) into a CW or TOF calibration. Pass the result to build_refinement/refine_powder so the wavelength and profile are right. Of a file with several banks it reads the lowest-numbered one (as GSAS-II opens it) unless `bank` names another; `fileBanks` gives the bank read and the banks in the file. Take the bank of the data. Every number it takes must be plain and finite (a Fortran D exponent such as 1D+0 is refused). `fileBanks.notRead` lists banks whose calibration could not be read, with the reason (asking for one is an error; a file with no readable bank is an error); `notRead` says what could not be read of the bank returned, such as a profile term, in which case the calibration alone is returned. A classic GSAS .prm: `warning` carries GSAS-II's own warning on the profile it reads (GSAS profile function 2 under the older PRCF header), whose terms are then not a calibration of the peak shape. The file is read as GSAS-II's scripting reader reads it: a line with a `#` anywhere is skipped, and a file without a final newline loses the last character of its last line.",
    inputSchema: {
      text: z.string().describe("Instrument-parameter file text"),
      bank: z.number().int().optional().describe("Bank number of a multi-bank file (default: its lowest-numbered bank)"),
    },
    fileInput: { text: "text" },
    handler: tools.parse_instrument,
  },
  {
    name: "build_refinement",
    title: "Build refinement parameter set",
    description: "Build the SYMMETRY-ALLOWED parameter set, bindings, and profile for a structure + pattern. Only symmetry-allowed parameters are created, so an agent cannot free a forbidden one. Feed `parameters`/`bindings`/`profile` to refine_powder. The background is Chebyshev with 4 terms, except on POWGEN time-of-flight data (an instrument file that names POWGEN or PG3, or a data file named PG3_… with an instrument file naming no instrument): log interpolation with 3 points; `profile.backgroundType` says which, so pass it on to export_bundle. With an instrument that gives S/L and H/L the axial asymmetry is on, at the file's values, as on the app's page (`asymmetry: false` switches it off).",
    inputSchema: {
      structure: anyObj.describe("StructureModel from parse_structure"),
      pattern: anyObj.describe("PowderPattern from parse_powder_data"),
      instrument: anyObj.optional().describe("InstrumentParameters (CW or TOF); defaults to CW λ=1.54 Å"),
      backgroundTerms: z.number().int().min(1).max(24).optional().describe("Number of background coefficients (default 4; 3 on POWGEN's log interpolation)"),
      backgroundType: z.enum(["chebyshev", "cosine", "powerSeries", "linInterpolate", "logInterpolate"]).optional().describe("Background basis (default chebyshev; logInterpolate on POWGEN TOF data)"),
      mustrain: z.enum(["isotropic", "uniaxial", "generalized"]).optional(),
      asymmetry: z.boolean().optional().describe(ASYMMETRY),
      calculatedWeights: z.boolean().optional().describe(CALCULATED_WEIGHTS),
    },
    handler: tools.build_refinement,
  },
  {
    name: "check_fit_range",
    title: "Check the fit range (the data's ends)",
    description: "The first step of a refinement: read the pattern's two ends and propose the fit window, as the GSAS-II tutorials do. The long-d end starts just below the first reflection (background only) unless the data hold peaks there no phase explains — magnetic order or another phase, which stay in. The far end stops in a gap below what is not real data: counts that step up and stay at the last points (a detector's or scan's edge), points with no counts, a line cut by the last point, the short-d stretch where no peak stands out of the noise, or (with a converged `result`) a stretch the model misses more than anywhere just inside. Every cut lies in a gap between reflections; a cut of more than 15 % of the points is flagged `large` — the user's call. Returns `low` and `high` (verdict, `cut`, findings with the evidence, notes on the counting σ), `proposed` (the window on the pattern's axis, or null), `proposedD` (Å), `interior` (spikes, missing points no window removes), `reading` (the same in words, each end named) and, when the structure has next to no reflection in the axis's d range, `axisWarning` (the axis is likely in another unit, or the wavelength wrong: ask the user before refining). Pass the window on as `fitRange` to refine_powder and check_cell_symmetry.",
    inputSchema: {
      structure: anyObj.describe("StructureModel: its reflections are where the cuts must not fall"),
      pattern: anyObj.describe("PowderPattern from parse_powder_data"),
      instrument: anyObj.optional().describe("InstrumentParameters; required for time-of-flight data (difC)"),
      extraPhases: anyArr.optional().describe("Other phases in the sample: their reflections count too"),
      parameters: anyArr.optional().describe("RefinementParameter[] at their current values (single phase), for the model's curve"),
      bindings: anyArr.optional(),
      profile: anyObj.optional(),
      result: anyObj.optional().describe("A converged RefinementResult for these parameters: its residual is read too"),
      fitRange: z.object({ min: z.number(), max: z.number() }).optional().describe("The current window on the pattern's own axis"),
      asymmetry: z.boolean().optional().describe(`${ASYMMETRY} Read only when \`parameters\` are left out.`),
    },
    handler: tools.check_fit_range,
  },
  {
    name: "check_cell_symmetry",
    title: "Check cell & space group (Le Bail sanity check)",
    description: "A sanity check at the START of a refinement, not a gate: does the cell index every peak, and does the data respect the space group's systematic absences? A Le Bail fit refines the cell from peak positions alone (free intensities), with back-to-back-exponential peaks that widen with d on time-of-flight data; then it reads the leftover (≥ `significance` σ counts). On 2θ data it also refines a zero shift and the axial-divergence asymmetry, and draws a lab tube's Kα₂. `reading` says what the check found in the app's words (first a wrong wavelength or difC, from the pattern's own peaks: one factor on every d, which the Le Bail fit cannot follow). `unindexedPeaks` mean a wrong cell or lattice, or a missing phase — settle these first; pass known impurities as `extraPhases`. `shoulders` are small bumps (≤ 3 %) within a few widths of a strong line: a profile tail the simple Le Bail shape misses, not a phase, and not counted against the cell. `absences.violated` is a FLAG, not a verdict: before the structure is refined, profile misfit or an impurity line reads the same way. Do not change the space group on it — note it, refine the structure to the best, and question the group last with review_symmetry on the refined residual. `absences.untestable` lists forbidden reflections too close to an allowed one to judge. Only d ≥ `dMin` (0.7 Å) is read. It cannot catch a too-LARGE cell (a supercell indexes anything) or a group with too FEW absences — read `limits`. `passed` and `cell` (the Le Bail cell) are the result. `leBail.stages` lists how each Le Bail stage ended (status, iterations); the one whose values are returned has `kept: true`. `leBail.unfinished`, present only when that kept stage did not converge, says so (e.g. \"stalled (cell)\"): the cell and Rwp are then those of an unconverged fit. `pointsLeftOut`: as in refine_powder.",
    inputSchema: {
      structure: anyObj.describe("StructureModel: its cell and space group are what is checked"),
      pattern: anyObj.describe("PowderPattern from parse_powder_data"),
      instrument: anyObj.optional().describe("InstrumentParameters; required for time-of-flight data (difC)"),
      extraPhases: anyArr.optional().describe("Phases known to be present (impurities): fitted alongside, each with its own expansion (±3 %) and peak width, and their reflections index peaks too"),
      fitRange: z.object({ min: z.number(), max: z.number() }).optional().describe("Window on the pattern's own axis"),
      dMin: z.number().positive().optional().describe("Smallest d-spacing read, Å (default 0.7)"),
      significance: z.number().positive().optional().describe("Leftover height, in σ, that counts as observed intensity (default 5)"),
    },
    handler: tools.check_cell_symmetry,
  },
  {
    name: "refine_powder",
    title: "Refine (constrained least squares)",
    description: "Run the deterministic Levenberg–Marquardt refinement of the FREED parameters (fix a parameter by setting its `fixed:true`). Returns refined values, esds, agreement (wR/GoF), the SVD/correlation/at-bound diagnostics, the observation count, and the residual — everything assess_refinement needs — plus `parameters`: the input set carrying the refined values, ready for the next block. The agent decides what to free; it never sets values. `pointsLeftOut`, present when points inside the window are left out of the fit and of wR (a repeated negative value taken for a mask, zeros judged padding, zeros in data that are not raw counts), gives their number and why: tell the user.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr.describe("RefinementParameter[] (set fixed:true/false to choose what refines)"),
      bindings: anyArr, profile: anyObj,
      instrument: anyObj.optional(),
      extraPhases: anyArr.optional().describe("Additional crystallographic phases (multi-phase)"),
      fitRange: z.object({ min: z.number(), max: z.number() }).optional(),
      maxIterations: z.number().int().min(1).max(200).optional(),
    },
    selectsFree: true,
    handler: tools.refine_powder,
  },
  {
    name: "assess_refinement",
    title: "Assess refinement (expert judgment)",
    description: "The judgment tool. Turn a refinement result into a structured expert read: a trust VERDICT (Toby GoF bands) plus ranked FINDINGS — dangerous correlations (with the physical reason), at-bound/unphysical parameters, ill-conditioning, over/under-parameterization, and UNEXPLAINED RESIDUAL PEAKS (the missing-phase / magnetic-order signal). Pass the refine_powder outputs straight in; a refine_pdf result is read in real space, without the GoF.",
    inputSchema: {
      result: anyObj.describe("RefinementResult from refine_powder"),
      parameters: anyArr,
      observationCount: z.number().int().nonnegative(),
      residual: z.object({
        d: z.array(z.number()), yObs: z.array(z.number()), yCalc: z.array(z.number()),
        sigma: z.array(z.number()).optional(),
        reflections: z.array(z.object({ d: z.number(), hkl: z.string(), phaseLabel: z.string() })).optional(),
        magneticNeutron: z.boolean().optional(),
        lineWidth: z.number().optional(),
      }).optional().describe("From refine_powder; enables missing-peak detection"),
      mode: z.enum(["powder", "single-crystal", "pdf"]).optional().describe("The fit's technique; default powder, or pdf when the parameters hold a PDF scale (a refine_pdf result): a PDF fit has no GoF band"),
    },
    handler: tools.assess_refinement,
  },
  {
    name: "suggest_next_steps",
    title: "Suggest next steps",
    description: "The decision tool. Given an assessment, return ranked next ACTIONS (sequencing the constrained refinement — never inventing values): fix an unphysical value, hold an at-bound parameter, break a correlation, hunt an impurity/magnetic phase, or validate a good fit before extending it.",
    inputSchema: { assessment: anyObj.describe("Output of assess_refinement") },
    handler: tools.suggest_next_steps,
  },
  {
    name: "interpret_structure",
    title: "Interpret structure (materials science)",
    description: "The materials tool. Read a refined structure for engineering/discovery signals: crystallite size & microstrain (microstructure), partial occupancy (off-stoichiometry / vacancies / doping), large displacement parameters (disorder), magnetic order, and bond-length sanity — each paired with its materials meaning.",
    inputSchema: {
      structure: anyObj, parameters: anyArr.optional(), esd: z.record(z.string(), z.number()).optional(),
      wavelength: z.number().positive().optional().describe("Å — needed for crystallite size"),
      magnetic: anyObj.nullable().optional(),
    },
    handler: tools.interpret_structure,
  },
  {
    name: "evaluate_pattern",
    title: "Evaluate pattern (no refinement)",
    description: "Compute the calculated pattern and agreement (wR/GoF) at the CURRENT parameter values — no refinement. The cheap what-if tool: tweak a value, evaluate, compare. Pass a magnetic model to get the nuclear and magnetic components separately (what do the moments alone contribute?). `pointsLeftOut`, present when points are left out of the fit and of wR (a repeated negative value taken for a mask, zeros judged padding, zeros in data that are not raw counts), gives their number and why: tell the user.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr, bindings: anyArr, profile: anyObj,
      magnetic: anyObj.nullable().optional().describe("MagneticModel — adds yNuclear/yMagnetic component curves"),
    },
    handler: tools.evaluate_pattern,
  },
  {
    name: "simulate_pattern",
    title: "Simulate pattern (structure only)",
    description: "Simulate the powder pattern of a structure on an instrument before any data exists — planning, phase identification by eye, generating a reference. Grid defaults: CW 5–120° 2θ; TOF the d = 0.6–6 Å band of the calibration. A TOF instrument file that gives the profile (a GSAS-II .instprm, a FullProf NPROF 9 .irf) is drawn as the page draws it: every term by its own program's function, Lorentzian part included, with the sample's rows at their starting values (a GSAS-II file: Lorentzian microstrain 1000, size 1 µm; a FullProf file: none, and that path is not yet checked against a FullProf run). Pass a magnetic model to include (and separate out) the magnetic contribution. With an instrument that gives S/L and H/L the peaks are drawn with the axial asymmetry, at the file's values (`asymmetry: false` draws them symmetric).",
    inputSchema: {
      structure: anyObj,
      instrument: anyObj.optional().describe("CW or TOF calibration; defaults to CW λ=1.54 Å"),
      xMin: z.number().optional(), xMax: z.number().optional(),
      points: z.number().int().min(100).max(20000).optional(),
      scale: z.number().positive().optional(),
      magnetic: anyObj.nullable().optional(),
      asymmetry: z.boolean().optional().describe(ASYMMETRY),
    },
    handler: tools.simulate_pattern,
  },
  {
    name: "reflection_list",
    title: "Reflection list (hkl, d, multiplicity)",
    description: "Unique hkl families with d-spacing and multiplicity for a structure, optionally with the instrument-frame position (2θ or TOF µs). Set absences:false to keep nuclear-extinct families — that is where AFM magnetic satellites live, and how you match an unexplained peak to a candidate hkl.",
    inputSchema: {
      structure: anyObj,
      dMin: z.number().positive().optional(), dMax: z.number().positive().optional(),
      absences: z.boolean().optional().describe("false keeps systematically-absent nuclear families"),
      instrument: anyObj.optional(),
    },
    handler: tools.reflection_list,
  },
  {
    name: "bond_geometry",
    title: "Bond lengths (sanity check)",
    description: "Nearest-neighbour bond lengths (Å) up to a cutoff from the symmetry-expanded structure, sorted shortest first, and each cation's bond-valence sum against its oxidation state (oxides and fluorides; Brese & O'Keeffe R₀, b = 0.37 Å; the CIF type symbol gives the state, else the tabulated one closest to the sum is assumed). The physical-plausibility check after refining positions: an impossibly short contact, or a sum more than ~15 % from the valence, means the refinement went somewhere unphysical or the site holds another element.",
    inputSchema: { structure: anyObj, cutoff: z.number().positive().max(8).optional() },
    handler: tools.bond_geometry,
  },
  {
    name: "analyze_site_symmetry",
    title: "Site symmetry, Wyckoff & refinable DOF",
    description: "Per-site symmetry: for each atom, its Wyckoff label (e.g. \"6h\", for the built-in space groups), multiplicity, point-group site symmetry, and the symmetry-allowed refinable degrees of freedom — free positional coordinates (0–3), anisotropic-ADP components (0–6), and magnetic-moment components (0–3). The parameterization guardrail: read this BEFORE freeing coordinates or moments so you never fight a symmetry constraint — an atom on a fixed special position has 0 free coordinates, and a site with `allowedMomentComponents: 0` cannot carry a moment. Also reports the crystal's overall point group.",
    inputSchema: { structure: anyObj },
    handler: tools.analyze_site_symmetry,
  },
  {
    name: "find_unexplained_peaks",
    title: "Find unexplained residual peaks",
    description: "Find peaks in the residual (obs − calc), classified against the model's lines — the impurity / magnetic-order signal, kept apart from misfits. `unexplained`: peaks on no phase's reflection or its tail (an impurity, the sample environment, magnetic satellites). `misfits`: peaks on or beside a known reflection — that reflection's intensity or shape not matched yet, which refining the structure, profile and corrections fixes; never an extra peak and never a reason to lower the symmetry. `k0Magnetic` is true when a neutron pattern of magnetic ions has its excess on nuclear lines at large d: the misfits may then be k = 0 magnetic order (give their d to search_propagation_vector). With per-point σ (refine_powder's residual carries it) a peak must stand 5σ above its own noise. Each peak has d, height, sigmas and the line it sits on or near; `reading` says what they mean.",
    inputSchema: {
      residual: z.object({
        d: z.array(z.number()), yObs: z.array(z.number()), yCalc: z.array(z.number()),
        sigma: z.array(z.number()).optional(),
        sigmaFrom: z.enum(["file", "counting"]).optional(),
        reflections: z.array(z.object({ d: z.number(), hkl: z.string(), phaseLabel: z.string() })).optional(),
        magneticNeutron: z.boolean().optional(),
        lineWidth: z.number().optional(),
      }).describe("From refine_powder (its residual: d, obs, calc, σ and every phase's reflections)"),
      options: z.object({ sigma: z.number().positive().optional().describe("Peak height in robust noise σ (default 8)"), limit: z.number().int().positive().optional().describe("Most peaks of each kind (default 12)") }).optional(),
    },
    handler: tools.find_unexplained_peaks,
  },
  {
    name: "review_symmetry",
    title: "Review the space group (last step)",
    description: "The LAST step of a Rietveld refinement, never the first: once scale, background, cell, positions, profile and ADPs are refined to convergence and the fit is still not good, read the refined residual at the reflections the primary phase's space group forbids. Returns the forbidden reflections that still carry intensity (`observedForbidden`), the same-lattice (translationengleiche) subgroups that allow them, smallest index first, with their domain counts (`candidates`), in a centred group the subgroups that drop a centring vector (`decentred`: an order the model averages, CsCl read as body-centred), and a `reading`. Intensity that differs on allowed reflections is what refinement fixes, never evidence against the group. A lower group is a new model refined again from the start, kept only if it fits these reflections without the misfit moving elsewhere — the user decides. A larger cell is not enumerated (read `limits`).",
    inputSchema: {
      structure: anyObj.describe("The refined primary phase (StructureModel)"),
      extraPhases: anyArr.optional().describe("Other refined phases: their reflections count as allowed"),
      residual: z.object({ d: z.array(z.number()), yObs: z.array(z.number()), yCalc: z.array(z.number()), sigma: z.array(z.number()).optional(), lineWidth: z.number().optional() }).describe("From the converged refine_powder"),
    },
    handler: tools.review_symmetry,
  },
  {
    name: "search_propagation_vector",
    title: "Search propagation vector k",
    description: "Rank candidate commensurate propagation vectors k (denominators 2/3/4/6; in a monoclinic or triclinic cell the mixed-sign ones too, such as (¼ 0 −¼)) by how many unexplained peak d-spacings their satellites G ± k explain, each within 0.02 Å or 0.5 % of d, the hkl range sized from the cell. Every peak given counts: `maxQ` drops those above a |Q| only when passed. Feed the d values from find_unexplained_peaks; the winning k goes to list_magnetic_subgroups.",
    inputSchema: {
      structure: anyObj,
      peakD: z.array(z.number().positive()).describe("Unexplained peak d-spacings (Å)"),
      options: z.object({ tolerance: z.number().positive().optional(), hklRange: z.number().int().positive().optional(), limit: z.number().int().positive().optional(), maxQ: z.number().positive().optional() }).optional(),
    },
    handler: tools.search_propagation_vector,
  },
  {
    name: "list_magnetic_subgroups",
    title: "List magnetic subgroup candidates",
    description: "Enumerate the magnetic subgroup candidates of the parent space group for a propagation vector k: conjugacy-class representatives with BNS identification, subgroup index, and domain count. At a single-arm k ≠ 0 the name (`label`, `bns`, `bnsNumber`) is that of the ordered structure's group in its magnetic cell (BNS type IV) and `setting` is its standard BNS cell in the parent's axes; the `operations` stay in the parent cell. At a two-arm k (such as (⅓,⅓,0)) a candidate is a decoration of the little group for the Fourier moment model, not a magnetic space group: no BNS name, and `note` says so. `maximal` marks the groups no other candidate contains (by containment, at any index: where no group closes on the whole little group they have index 4); they are listed whatever `maxIndex` (default 8) cuts. The chosen candidate's `operations` feed allowed_moments and build_magnetic_model.",
    inputSchema: {
      structure: anyObj,
      k: z.array(z.number()).length(3).optional().describe("Propagation vector, default (0,0,0)"),
      maxIndex: z.number().int().min(2).max(48).optional().describe("Leave out non-maximal groups above this index (default 8)"),
    },
    handler: tools.list_magnetic_subgroups,
  },
  {
    name: "allowed_moments",
    title: "Allowed moment directions per site",
    description: "The site-symmetry analysis: which moment directions the magnetic group allows on each site (null space of the magnetic stabilizer, with the k-phase). Dimension 0 = moment symmetry-forbidden; the basis spans exactly what a refinement may vary. A group lower than the nuclear one can split a site's orbit: `orbits` then lists each split orbit (its anchor, dimension and basis), `dimension` is their sum and `basis` the first orbit's. Matches GSAS-II's per-site moment rules.",
    inputSchema: {
      structure: anyObj,
      operations: anyArr.optional().describe("Magnetic group operations (default: the structure's own)"),
      k: z.array(z.number()).length(3).optional(),
      siteLabels: z.array(z.string()).optional(),
    },
    handler: tools.allowed_moments,
  },
  {
    name: "build_magnetic_model",
    title: "Build symmetry-allowed magnetic model",
    description: "Build the magnetic model + moment-mode parameters for chosen ion sites under a magnetic subgroup: amplitudes over the symmetry-ALLOWED directions only, co-located (occupancy-disorder) ions tied to one moment, split orbits as independent sublattices. The refinement cannot leave the allowed space by construction. For a k with two distinct arms (−k ≢ k: ¼-, ⅓-type or incommensurate) every mode carries a cosine AND a sine (quadrature) amplitude — complex Fourier coefficients, the representation helices/cycloids need (`fourier: true`); `phaseGaugeParameterId` names the one sine amplitude that must stay FIXED (the global modulation phase is unobservable). Read `propagation` for the k classification. `refineK: true` also appends the propagation vector as refinable rows (prop_k1..3, reciprocal-lattice units): only the components the little group of k leaves free (a component on the same symmetry line follows as a tie), capped at 0.005 r.l.u. per cycle and bounded between the half-integers around k; a self-conjugate k (0 or ½-type), a special mode basis or a commensurate k (each component a fraction with denominator ≤ 12, as kFraction reads it) holds k fixed: a commensurate k is held, never refined — read `kRefinement.notes`. Powder only: single-crystal and mPDF refinements keep k fixed. Feed the outputs to refine_moments, the moments fit, passing `phaseGaugeParameterId` on when present. To avoid a wrong moment minimum, search first: refine_magnetic_powder with `restarts` and only the moment rows in `free` (the moment rows come fixed), then refine_moments on its `parameters`.",
    inputSchema: {
      structure: anyObj,
      ionLabels: z.array(z.string()).min(1).describe("Magnetic site labels, e.g. [\"Mn1\"]"),
      operations: anyArr.optional().describe("Magnetic subgroup operations from list_magnetic_subgroups"),
      k: z.array(z.number()).length(3).optional(),
      moment: z.number().positive().optional().describe("Seed amplitude in µ_B (default 1)"),
      tieSameSite: z.boolean().optional(),
      refineK: z.boolean().optional().describe("Also refine the propagation vector (symmetry-allowed components, powder only), for an incommensurate k: a commensurate k (each component a fraction with denominator ≤ 12) is held, never refined, and kRefinement.notes says so"),
    },
    handler: tools.build_magnetic_model,
  },
  {
    name: "rank_next_parameters",
    title: "Rank next parameters (sensitivity)",
    description: "The next-step diagnostic: rank the currently-FIXED parameter groups by the χ² improvement freeing them is expected to buy (Gauss–Newton estimate from probed Jacobian columns at the current values). Read `predictedWr` vs `wrNow` for absolute progress — on a converged model every group promises nothing. A LOCAL probe: align the pattern first; badly displaced peaks under-credit the cell/zero groups. `pointsLeftOut`: as in refine_powder.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr, bindings: anyArr, profile: anyObj,
      magnetic: anyObj.nullable().optional(),
    },
    selectsFree: true,
    handler: tools.rank_next_parameters,
  },
  {
    name: "refine_magnetic_powder",
    title: "Refine a magnetic powder model (one side at a time)",
    description: "Refine a nuclear + magnetic model against a powder pattern, one side at a time: the nuclear rows with the moments held, or the moment rows with the nuclear model held. With only moment rows free it is a single moments step, and `note` says so: for the moments to report, use refine_moments (the moments fit, in rounds with the scale and the background). A call that frees moment rows or a k component together with nuclear rows is refused; every other row is nuclear, the scale and the background too. `joint: true` runs that joint fit all the same: it is not MATERIA's method, and the result is labelled a joint fit (`note`, `result.methodNote`). Staged by default: scale + background converge with moments and profile held, then everything requested is freed — in a joint fit a poor moment start can collapse the scale against exploding moments. Combine the nuclear parameters/bindings from build_refinement with the moment set from build_magnetic_model. Returns the result, the refined `parameters` (ready for the next call), the refined magnetic model, and separated nuclear/magnetic component curves. The moments have several local minima (magnetic intensity is quadratic in them), so a single run can land in the wrong one: with only the moment rows free, pass `restarts` (e.g. 12) to restart the moments from kicked starts on the frozen nuclear model first; `multiStart` then reports the costs, the ±m-canonical answer, and any poorly determined moment directions. `pointsLeftOut`: as in refine_powder.",
    inputSchema: {
      structure: anyObj, magnetic: anyObj, pattern: anyObj,
      parameters: anyArr.describe("Nuclear + moment parameters (set fixed:false on what refines)"),
      bindings: anyArr, profile: anyObj.describe("From build_refinement: the peak shape, η, the Lorentz factor and the background basis"),
      extraPhases: anyArr.optional().describe("Additional (non-magnetic) crystallographic phases, as for refine_powder"),
      fitRange: z.object({ min: z.number(), max: z.number() }).optional().describe("Window on the pattern's own axis, as for refine_powder"),
      staged: z.boolean().optional(),
      maxIterations: z.number().int().min(1).max(200).optional(),
      restarts: z.number().int().min(0).max(40).optional().describe("Moment restarts before the fit of the free rows (default 0). Use it when choosing between magnetic groups or when the moments look odd: one LM run lands in the nearest of several moment minima"),
      seed: z.number().int().optional().describe("Seed for the restart kicks (reproducible runs)"),
      joint: z.boolean().optional().describe("Run a joint fit although moment rows and nuclear rows are free together. Not MATERIA's method; the result is labelled a joint fit (`note`, `result.methodNote`). Without it such a call is refused"),
    },
    selectsFree: true,
    handler: tools.refine_magnetic_powder,
  },
  {
    name: "refine_moments",
    title: "Refine moments (nuclear model held)",
    description: "The moments fit: refine the moment amplitudes of a magnetic model against a powder pattern with the nuclear model held, as the app's Refine moments does. It runs in rounds: the moments with every nuclear row held, then the scale and the background with the moments held, until no moment moves by 0.1 of its esd (at most 10 rounds), ending on the moments. A moment and a nuclear row never refine in one step. The tool decides which rows each step refines and reads no `fixed` flag, so it works on the rows as build_magnetic_model returns them: every moment amplitude refines except a tied one (a row with an `expression`; ions sharing a site share one row) and the phase gauge, every untied scale and background row is re-refined, and no other row moves. A component is held by a tie only; to refine a chosen subset once, use refine_magnetic_powder with only those rows free (one moments step, no rounds). For a two-arm k pass `phaseGaugeParameterId` as build_magnetic_model returned it: that row stays held, and without it the call is refused. k is held: a k row passed free is not refined, and `kHeld` says so. The fit starts from the values in `parameters` and runs no moment search; to search first, call refine_magnetic_powder with `restarts` and only the moment rows free, and pass its `parameters` here. An amplitude the fit leaves at exactly 0 (where it has no gradient) is kicked to 0.1 µB and refitted, and kept only when Hamilton's test at 5 % says the data require it (several such amplitudes one at a time, the least needed dropped first), otherwise held at 0 with no esd and the largest value the data allow, the 95 % profile limit (`zeroStart.perRow`: each row's Δχ², F, `z` and `upperLimit`); rows whose direction the data do not determine get no esd (`directionNotDetermined`). Combine the parameters/bindings of the nuclear fit with the moment set from build_magnetic_model. Returns `moments` and their `esd` (with the uncertainty of the scale and the background in them: `esdIncludes`; `esdAloneReason` where they could not be included), `rounds`, `settled`, `lastShiftOverEsd`, `wR`, the re-refined rows (`reRefined`), `zeroStart` and `directionNotDetermined` where they apply, a one-line `reading`, the refined `parameters` (values only, every `fixed` flag as it was passed; ready for the next call), the refined magnetic model, separated nuclear/magnetic component curves, and `pointsLeftOut` as in refine_powder.",
    inputSchema: {
      structure: anyObj, magnetic: anyObj, pattern: anyObj,
      parameters: anyArr.describe("Nuclear + moment parameters, as the nuclear fit and build_magnetic_model returned them. No `fixed` flag is read: the tool sets what each step refines"),
      bindings: anyArr, profile: anyObj.describe("From build_refinement: the peak shape, η, the Lorentz factor and the background basis"),
      extraPhases: anyArr.optional().describe("Additional (non-magnetic) crystallographic phases, as for refine_powder"),
      fitRange: z.object({ min: z.number(), max: z.number() }).optional().describe("Window on the pattern's own axis, as for refine_powder"),
      phaseGaugeParameterId: z.string().optional().describe("For a two-arm k only: the id build_magnetic_model returned as `phaseGaugeParameterId`. That row stays held"),
    },
    handler: tools.refine_moments,
  },
  {
    name: "parse_single_crystal_data",
    title: "Parse single-crystal reflections",
    description: "Parse single-crystal integrated intensities — a FullProf .int, a SHELX HKLF 4 .hkl (also embedded in a CIF), a .fcf CIF reflection loop, an SNS TOPAZ time-of-flight .hkl (each reflection with its own wavelength, 2θ, path length and run, detected from its columns), or a plain h k l I σ list — into a SingleCrystalDataset. A reflection CIF can name the probe and one wavelength (`dataset.radiation`); `note` says when only one of them was given and what was assumed (X-rays without a wavelength: the named tube's Kα, else 0.71073 Å). With neither, neutrons at 1.54 Å are assumed. An invalid wavelength, several different ones and electron radiation stop the read. The intensities are taken as corrected F² (Lorentz, polarization and absorption applied in data reduction), as every single-crystal program takes them; a FullProf .int that lists F (Itypdata = 1) is squared on reading, σ(F²) = 2|F|σ(F) but at least 2σ(F)² (MATERIA's own rule for a weak F, which may be off), a negative F as the negative intensity −F², and `note` says so; so is a CIF loop of F. Refused by name: a list of F whose minus signs are phase signs (a negative F below −5σ(F²), one without σ, or more than 40 % of the F negative; above 30 % `note` warns: tell the user), a .int of powder intensities (Ipow = 2), one with overlapped twin reflections or several twin domains, and a third line or k list it cannot read. A satellite of a .int file's k list comes back at its real indices H + k, as (1, 0, 1.5) for H = (1, 0, 1) and k = (0, 0, ½), and the dataset keeps the file's list (kVectors), so that a write gives it back. ALWAYS pass `name`: .int and .fcf are detected from the text, but HKLF 4 is fixed-column and looks exactly like a free-format list, so only the .hkl filename selects the column-exact reader (whitespace-splitting an HKLF 4 row reads σ as the intensity once F² ≥ 10000.00 fills its field). `format` reports which reader ran. Parse the nuclear and magnetic files, then merge_magnetic_supercell into one dataset for the magnetic refinement. A 0 0 0 row (the forward beam, not a Bragg reflection) is skipped by default — pass skipForwardBeam:false for a fundamental-indexed MAGNETIC file, where 0 0 0 is the satellite at k itself.",
    inputSchema: {
      text: z.string().describe("FullProf .int, SHELX .hkl, reflection CIF, .fcf, or plain h k l I σ file text"),
      name: z.string().optional().describe("The FILE NAME — required for a SHELX .hkl, which is only recognized by extension"),
      id: z.string().optional().describe("Dataset id (bind a scale to it)"),
      skipForwardBeam: z.boolean().optional().describe("Skip a 0 0 0 row — the forward beam (default true). Pass false for a fundamental-indexed magnetic file, whose 0 0 0 is the satellite at k."),
    },
    fileInput: { text: "text", name: "name" },
    handler: tools.parse_single_crystal_data,
  },
  {
    name: "write_single_crystal_data",
    title: "Write single-crystal .int",
    description: "Serialize a SingleCrystalDataset to a FullProf .int file (h k l F² σ cod through the declared Fortran format). A satellite given by its real indices, such as 1 0 0.5, is written as fundamental + propagation vector: about the dataset's own k list when it has one (kVectors, kept from the .int it was read from), in that order; about its one k when it is a magnetic file's fundamentals (propagation); else about vectors with each component in (−½, ½]. Or pass kVectors + per-reflection kIndex (satellite = H + k_nv; pending external FullProf validation). Indices are never rounded. Without `format` the columns are sized so that F² and σ read back as given to four significant figures of σ (of F² itself, for a row without σ); a `format` too coarse for that is refused. Round-trips with parse_single_crystal_data.",
    inputSchema: {
      dataset: anyObj,
      wavelength: z.number().min(0).optional(),
      title: z.string().optional(),
      format: z.string().optional().describe("Fortran format, e.g. (3i4,2f8.2,i4); omit it to have one that holds the data"),
      kVectors: anyArr.optional().describe("Propagation vectors as [[k1,k2,k3],…]"),
    },
    handler: tools.write_single_crystal_data,
  },
  {
    name: "expand_structure_supercell",
    title: "Expand structure to magnetic supercell",
    description: "Expand a nuclear structure into the magnetic supercell of a commensurate k — an exact geometric regrouping (full orbits explicit, replicated per cell, P1; positions and occupancies copied, an anisotropic ADP turned by each image's operation). Pair with merge_magnetic_supercell: the merged reflections refine against this structure with the nuclear scaffold frozen. The refined scale becomes k_base/N² (N = cells per supercell), identically for nuclear and magnetic intensities.",
    inputSchema: {
      structure: anyObj,
      k: z.array(z.number()).length(3).describe("Propagation vector, e.g. [0.25, 0, 0.25]"),
    },
    handler: tools.expand_structure_supercell,
  },
  {
    name: "build_modulated_moment_model",
    title: "Build k-modulated supercell moments",
    description: "Build the k-modulated magnetic model on the expanded supercell: one amplitude per sublattice drives every replica of its parent site through cos(2πk·L + φ), so replica moments are tied by the modulation and magnetic ions sit exactly at the nuclear positions. Returns the expanded structure + magnetic model + parameters/bindings; add a scale and a magneticScale tied to it, then refine against the merged supercell dataset.",
    inputSchema: {
      structure: anyObj,
      k: z.array(z.number()).length(3).describe("Propagation vector, e.g. [0.25, 0, 0.25]"),
      ions: anyArr.describe("[{site, direction:[da,db,dc], phase?}] — base-cell site label, crystal-axis direction, modulation phase (rad)"),
      moment: z.number().optional().describe("Starting amplitude (µB). Default 1."),
    },
    handler: tools.build_modulated_moment_model,
  },
  {
    name: "merge_magnetic_supercell",
    title: "Merge nuclear + magnetic to supercell",
    description: "Merge a nuclear + magnetic single-crystal reflection pair (both indexed in the nuclear cell: the magnetic reflections either at their real indices H + k, as parse_single_crystal_data gives a .int file's satellites, or as the fundamentals H, the FullProf single-k convention; a satellite at −k is taken as its Friedel opposite at +k. Satellites of another k are refused) into one dataset in the magnetic supercell, where k becomes an integer reciprocal-lattice vector. Feed the result to a magnetic structure refinement. k must be commensurate and axis-diagonal.",
    inputSchema: {
      nuclearDataset: anyObj,
      magneticDataset: anyObj,
      k: z.array(z.number()).length(3).describe("Propagation vector, e.g. [0.25, 0, 0.25]"),
    },
    handler: tools.merge_magnetic_supercell,
  },
  {
    name: "parse_pdf_data",
    title: "Parse reduced PDF G(r)",
    description: "Parse a reduced pair-distribution-function file (.gr/.sq/.fq — diffpy PDFgetX3, PDFgetN or Mantid dialect) or a PDFgui fit export (.fgr) into a PdfPattern with its total-scattering metadata (Qmax, Qdamp, composition). For .fgr, `signal` picks the curve: 'observed' (default, Gcalc+Gdiff) or 'difference' (the fit residual — the mPDF signal for a neutron nuclear fit). When the file names no radiation the summary says `radiationAssumed: true` (read as X-ray): ask, and parse again with `scatteringType` if it is neutron data. The real-space entry point: feed `pattern` to build_pdf_model / refine_pdf. `summary.rowsLeftOut` counts the rows that gave no point (a field empty, missing or not a number) and lists the first line numbers: tell the user. A file that can be read two ways, such as one whose commas may be decimal commas or separators, is an error that names the line.",
    inputSchema: {
      text: z.string().describe("Reduced PDF file text"),
      filename: z.string().optional(),
      signal: z.enum(["observed", "difference"]).optional().describe(".fgr only: which curve becomes the pattern"),
      scatteringType: z.enum(["neutron", "xray"]).optional().describe("The radiation, when the file does not name it (G(r) files only)"),
    },
    fileInput: { text: "text", name: "filename" },
    handler: tools.parse_pdf_data,
  },
  {
    name: "build_pdf_model",
    title: "Build PDF parameter set",
    description: "Build the SYMMETRY-ALLOWED PDF parameter set for a structure (plus optional extra phases) against an observed G(r): the PDF scale (seeded to the least-squares optimum), the Qdamp/Qbroad instrument envelope (seeded from the header, fixed), correlated-motion δ1/δ2 and sratio/rcut, the particle-diameter envelope, and the symmetry-reduced cell/positions/ADPs/occupancies. Feed `parameters`/`bindings`/`restraints` to refine_pdf. CHECK `warnings`: it names any site with no displacement parameter (B_iso = 0, e.g. a CIF with no U_iso/B_iso column) — that gives delta-sharp G(r) peaks and a collapsed scale, so the fit converges on a meaningless model. Set a B_iso before refining.",
    inputSchema: {
      structure: anyObj.describe("StructureModel from parse_structure"),
      pattern: anyObj.describe("PdfPattern from parse_pdf_data"),
      extraPhases: anyArr.optional().describe("Additional crystallographic phases (multi-phase G(r) sum)"),
    },
    handler: tools.build_pdf_model,
  },
  {
    name: "refine_pdf",
    title: "Refine against G(r) (real space)",
    description: "Run the deterministic least-squares PDF refinement of the FREED parameters against an observed G(r) — real-space Rietveld with uniform weights (G(r) errors are correlated; Rw is a relative indicator). Flat co-refinement or the staged sequence (scale → cell → ADP → δ1 → positions); single- or multi-phase; restrict with `fitRange` (low r below r_poly is reduction artifact). Returns refined values, esds, agreement, diagnostics, the refined `parameters` (ready for the next call), the r-space residual, and — in `warnings` — any correlated-motion model conflict or missing-ADP defect that makes the reported convergence meaningless.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr.describe("RefinementParameter[] (set fixed:true/false to choose what refines)"),
      bindings: anyArr,
      restraints: anyArr.optional(),
      extraPhases: anyArr.optional().describe("Additional crystallographic phases (multi-phase)"),
      staged: z.boolean().optional(),
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
      maxIterations: z.number().int().min(1).max(200).optional(),
    },
    selectsFree: true,
    handler: tools.refine_pdf,
  },
  {
    name: "refine_pdf_boxcar",
    title: "Boxcar scan over r (PDF)",
    description: "Run a BOXCAR (sliding-window) PDF refinement: refit the freed parameters inside a fixed-width r-window slid across the data, each box seeded from the previous one, and report how every parameter drifts with the box center. This is the r-resolved read of a structure — a value that changes with the box center means the LOCAL structure (low r) differs from the AVERAGE one (high r), which a single whole-range fit averages away. Every box has exactly `width`; a trailing span too short for a full box is not fitted (reported in `warnings`). Each box is seeded from the previous one, which makes the series PATH-DEPENDENT — set `restarts` to re-search each box from randomly perturbed starts and keep the best, so a drift is not one box's local minimum inherited by the rest. Read a value only where its box fitted well (`boxes[].rWeighted`, `boxes[].status`) and where the esd is small compared with the drift — narrow boxes hold few points, so esds grow as the box shrinks. Hold Qdamp/Qbroad fixed: they are instrument constants, not functions of r.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      extraPhases: anyArr.optional().describe("Additional crystallographic phases (multi-phase G(r) sum), as for refine_pdf"),
      parameters: anyArr.describe("RefinementParameter[] (set fixed:true/false to choose what is tracked)"),
      bindings: anyArr,
      restraints: anyArr.optional(),
      range: z.object({ min: z.number(), max: z.number() }).optional().describe("r span to scan (A); defaults to the whole pattern"),
      width: z.number().positive().describe("Box width (A) — fixed for every box"),
      step: z.number().positive().describe("Center-to-center advance (A); width/2 gives half-overlapping boxes"),
      direction: z.enum(["up", "down"]).optional().describe("Scan order: 'up' = small r to large r (default), 'down' = reverse. Call the tool once each way with the SAME parameters to test path dependence: where the two tracks agree the drift is in the data, where they separate by more than their combined esd the value is set by where the fit started."),
      seedFromPrevious: z.boolean().optional().describe("Seed each box from the previous box's refined values (default true)"),
      restarts: z.number().int().min(0).max(20).optional().describe("Randomly perturbed restarts per box beyond the seeded start; the lowest-chi2 one wins and seeds the next box. Use when a track may have inherited one box's local minimum — seeding forward makes the series path-dependent. Costs (restarts + 1)x the scan. Default 0."),
      maxIterations: z.number().int().min(1).max(200).optional(),
    },
    selectsFree: true,
    handler: tools.refine_pdf_boxcar,
  },
  {
    name: "estimate_correlation_length",
    title: "Correlation length from the misfit (PDF)",
    description: "How far a local distortion reaches, from the residual of an AVERAGE-model fit to G(r) (refine_pdf's `residual`, the whole window fitted in the average group). No refinement: |G_obs − G_calc| is integrated in a fixed-width box slid across r, and a decay is fitted to the box integrals against the box center r_b (unweighted least squares, every amplitude ≥ 0). With Q_damp (`qdamp`, else the pattern's header value) the instrument's envelope E(r) = exp(−(Q_damp·r)²/2) is inside the model, y = ⟨E(r)·(a·exp(−r/ξ) + c)⟩_box + bk: the data and the model both carry E and the noise does not, so a·exp(−r/ξ) is the local departure, c the average model's own misfit and bk the noise floor, and ξ is the decay past the instrument's. Without Q_damp it is y = a·exp(−r_b/ξ) + bk, which reads the instrument's damping as part of ξ. Where the local structure departs from the average one the misfit is large at low r and falls beyond the distance over which the departure is correlated: ξ is that length, the misfit's 1/e decay length — not a refined region size, and not comparable with a threshold read off a refined parameter or with fit_two_phase_correlation_length's ξ. `integral` is ∫|ΔG| dr in Å⁻¹. Returns the boxes (with `pattern`, each box's `esd` from the data's σ(G), enlarged for points correlated over π/Qmax; `errorBars` says which), `fit` (ξ, a, bk, and with the envelope c as `damped`, with esds from the residual variance, as scipy's curve_fit gives them; the fit is unweighted), or `issue` when no ξ can be read (a misfit that does not fall with r faster than the envelope), `fitted` (the model per box), `envelope` (Q_damp, `alone`: the ξ the envelope by itself reads as on these boxes, and a caption), `plain` (ξ without the envelope, to compare), `signal` (the same decay, with the same envelope, on each box's ∫|G_obs| dr, the box's `signal`: past the envelope the data's own amplitude still falls with the peak broadening), and `warnings` on how far to trust ξ: a misfit ξ not clearly shorter than the signal's (it may be the fading signal rather than a local structure), a misfit that has not levelled off inside the range (ξ over a third of the box centers' span), ξ shorter than two steps, and overlapping boxes, whose shared points make the esd an understatement. The range must lie where the model was calculated (refine_pdf's fit window, the default).",
    inputSchema: {
      residual: z.object({ r: z.array(z.number()), gObs: z.array(z.number()), gCalc: z.array(z.number()) }).describe("From refine_pdf: its residual, of the average model fitted over the whole window"),
      pattern: anyObj.optional().describe("The PdfPattern from parse_pdf_data: each box then gets an esd from the data's sigma(G) and Qmax (no esds without sigma); the fit stays unweighted"),
      range: z.object({ min: z.number(), max: z.number() }).optional().describe("r span to box (A); default: where the residual has a calculated G(r) — the window refine_pdf fitted"),
      width: z.number().positive().optional().describe("Box width (A), default 5"),
      step: z.number().positive().optional().describe("Advance between boxes (A), default 2.5 (half the width)"),
      qdamp: z.number().nonnegative().optional().describe("Q_damp (1/A) of the fit, a standard's calibration held in it: its envelope goes inside the model. Default: the pattern's header value; 0 or none fits without the envelope"),
    },
    handler: tools.estimate_correlation_length,
  },
  {
    name: "fit_two_phase_correlation_length",
    title: "Correlation length from a two-phase fit (PDF)",
    description: "How far a local distortion reaches, by a two-phase crossover fit of G(r): G(r) ≈ c·[G_avg + a·γ(r)·(G_loc − G_avg)]. G_avg is the AVERAGE model at `parameters` (refine_pdf's, fitted over the whole window); G_loc the same model with one boxcar box's structural values (`local.values`, e.g. refine_pdf_boxcar's `evolution` at its lowest-r box, and `local.window` that box), its scale, Qdamp, Qbroad and correlated-motion rows the average's — so both carry the same instrument damping and broadening, and the fading of G(r) is in the model, not in ξ. γ(r), the chance that two atoms r apart share a locally ordered region, is exp(−r/ξ) (`exp`) or the overlap of spherical regions of diameter d (`sphere`): ξ is γ's 1/e length and d the regions' diameter (a sphere of d = 8ξ/3 has the same ∫γ dr), neither a threshold read off a refined parameter, and the crossover model is MATERIA's own construction; the closest published precedent we found fits a spherical-domain form factor to refined bond lengths (Qiu et al., PRL 94, 177203 (2005)). ξ assumes a crossover form; it is not a domain or twin size. No refinement of the structure: for each length the model is linear in (c, c·a), and the length is found by a one-dimensional search. Returns each form's `length`, its `interval` (Δχ² ≤ 1, the points counted as (range)·Qmax/π independent ones; `hi` null = no upper end in the range) and `interval95`, `amplitude` a and `scale` c; `gate` (the share of the average model's misfit G_loc − G_avg explains inside the local box: low means ξ describes only that part); `support` (Δχ² of dropping the local term, and of a local structure that never fades); `boxes` (the residual projected on G_loc − G_avg box by box, ≈ a·γ(r_b)); `issue` when no crossover can be read; `forms` (Δχ² between the two forms fitted, sphere − exp, counted as `support` is on the better fit's residual variance: `twoStep` for the fits above, `joint` for the joint fits, null where both forms were not fitted; positive = exp(−r/ξ) fits better, negative = the spherical regions; `note` says it in a line under the caution); and `warnings`. The interval treats the residual, misfit included, as noise; it does not carry the models' bias. On G(r) of known ξ it held the truth as often as it should when both models were right, but an average model refined without the local term pulled ξ well outside it; the choice of local box and form moves ξ too. Joint fit (`joint: true`): `joint.exp` and `joint.sphere` refine the average model's free rows together with the length and a (G = G_avg(p) + a·γ(r)·(G_loc − G_avg(p))), from the two-step crossover and from twice its length (the lower Rw kept; a warning when the two ends disagree), since the two-step reading leaves the average fit as it was, which on G(r) of known ξ read ξ short. It takes about 1–2 min per form on a 60 Å window (two starts each). It applies no restraints: this tool takes none, so the average fit's (refine_pdf's `restraints`) are not carried into the joint fit, and a row they held in place refines without them. Each gives `length` with `esd` (the curvature's, times √(N/N_ind)) and `interval` (±esd) / `interval95` (±1.96 esd), `determined` (false when the data do not hold the length or a: `esd`, the intervals' ends and the amplitude's esd then arrive as null), `amplitude` a (≥ 0) with its scaled esd, `scale`, `rw`, `status`, the average's free rows at the joint fit (`average`, by id), the local rows that refined with them, at the joint fit (`local`, by id: by default the local structure's rows that are not fixed, see `localRows`; absent when none refined), and `warnings`. `joint.exp` and `joint.sphere` are null when the two-step fit gives no crossover to start from (`issue` says why). `localRows` and `rho0` apply to the joint fit only.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr.describe("RefinementParameter[] of the average fit (refine_pdf's `parameters`)"),
      bindings: anyArr,
      local: z.object({
        values: z.record(z.string(), z.number()).optional().describe("Parameter id → value: one boxcar box's refined values (its structural rows are used; scale, Qdamp, Qbroad, δ1, δ2, sratio, rcut and spdiameter stay the average's). Required without `localStructure`; with it, optional values for its rows"),
        free: z.array(z.string()).optional().describe("Without `localStructure`, for the joint fit with the local rows free (`localRows: \"free\"`, the default): the ids of the rows that box refined (the rows free in the `parameters` given to refine_pdf_boxcar). Only these are freed, never the scale, instrument or correlated-motion rows. `values` cannot say which they are (the boxcar's `evolution` holds every row), so without `free` no local row is freed"),
        window: z.object({ min: z.number(), max: z.number() }).describe("The box those values were refined over (A): the gate is read there"),
      }),
      localStructure: z.object({ structure: anyObj, parameters: anyArr, bindings: anyArr }).optional().describe("A separate local structure (e.g. a subgroup CIF's, build_pdf_model's rows refined by refine_pdf over `local.window`): G_loc is computed from it, its scale, Qdamp, Qbroad and correlated-motion rows the average's. Absent: G_loc is the average's rows with `local.values`"),
      joint: z.boolean().optional().describe("Also refine the average model's free rows together with the length and a (from this call's two-step fit, each form from two starts): `joint`. Takes about 1–2 min per form on a 60 Å window; default false"),
      localRows: z.enum(["hold", "free"]).optional().describe("In the joint fit, refine the local structure's structural rows too (\"free\", the default): with `localStructure`, its rows that are not `fixed`; without it, the rows `local.free` names. \"hold\" keeps them all at their values"),
      rho0: z.enum(["local", "average"]).optional().describe("G_loc's baseline density in the joint fit: the local structure's own (default) or the average's"),
      range: z.object({ min: z.number(), max: z.number() }).optional().describe("r span to fit (A); default the whole pattern"),
      width: z.number().positive().optional().describe("Projection box width (A), default 5"),
      step: z.number().positive().optional().describe("Projection box step (A), default 2.5"),
    },
    handler: tools.fit_two_phase_correlation_length,
  },
  {
    name: "build_mpdf_model",
    title: "Build magnetic-PDF parameter set",
    description: "Build the magnetic-PDF (mPDF) parameter set: the nuclear PDF rows (scale seeded from the nuclear curve) plus the four mPDF rows — ordered scale, paramagnetic scale, magnetic peak σ, and the short-range-order correlation length ξ — and the symmetry-allowed moment modes from build_magnetic_model. The mPDF rows start FIXED because `mpdfOrdScale` is degenerate with the moment magnitude; free the moments OR the ordered scale, not both. Feed `parameters`/`bindings`/`magnetic` to refine_mpdf. COMMENSURATE k ONLY (every component a rational with denominator ≤ 12): an incommensurate k has no periodic spin box and is REJECTED, not approximated. CHECK `warnings`: non-neutron data, an empty spin field, and any site with no displacement parameter (B_iso = 0) all make the result meaningless.",
    inputSchema: {
      structure: anyObj.describe("StructureModel from parse_structure"),
      pattern: anyObj.describe("PdfPattern from parse_pdf_data — must be neutron for a magnetic term"),
      magnetic: anyObj.describe("MagneticModel from build_magnetic_model"),
      parameters: anyArr.describe("Moment-mode RefinementParameter[] from build_magnetic_model"),
      bindings: anyArr.describe("Moment-mode ParameterBinding[] from build_magnetic_model"),
    },
    handler: tools.build_mpdf_model,
  },
  {
    name: "refine_mpdf",
    title: "Refine magnetic PDF (real space)",
    description: "Co-refine the nuclear G(r) and the magnetic d_mag(r) against one observed NEUTRON PDF — the real-space counterpart of refine_magnetic_powder (Frandsen & Billinge 2015 unnormalized mPDF, added into the same residual). Flat co-refinement or the staged sequence (scale → cell → ADP → δ1 → moments → positions); restrict with `fitRange`. Returns refined values, esds, agreement, diagnostics, the refined `parameters` (ready for the next call), the refined magnetic model, and separated nuclear/magnetic component curves. COMMENSURATE k ONLY — an incommensurate k is rejected (refine it against Bragg satellites with refine_magnetic_powder instead). X-ray patterns get no magnetic term (reported in `warnings`).",
    inputSchema: {
      structure: anyObj, magnetic: anyObj.describe("MagneticModel from build_magnetic_model / build_mpdf_model"),
      pattern: anyObj,
      parameters: anyArr.describe("RefinementParameter[] from build_mpdf_model (set fixed:true/false to choose what refines)"),
      bindings: anyArr,
      restraints: anyArr.optional(),
      staged: z.boolean().optional(),
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
      maxIterations: z.number().int().min(1).max(200).optional(),
    },
    selectsFree: true,
    handler: tools.refine_mpdf,
  },
  {
    name: "compute_mpdf_components",
    title: "Separate nuclear vs magnetic G(r)",
    description: "Split the calculated G(r) into its nuclear and magnetic parts at the CURRENT parameter values, without refining. Use it to check whether a candidate spin model produces enough magnetic signal to fit. `magneticFraction` is the RATIO peak|magnetic| / peak|nuclear| — 0.01 is 1%, and below about that the moments are effectively unconstrained by the data (a strongly magnetic neutron PDF runs 0.1–1). Always read it with `nuclearPeak`/`magneticPeak`: the ratio is reported as 0 when the nuclear peak is zero, which means a degenerate nuclear model, not weak magnetism.",
    inputSchema: {
      structure: anyObj, magnetic: anyObj, pattern: anyObj,
      parameters: anyArr, bindings: anyArr,
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
    },
    handler: tools.compute_mpdf_components,
  },
  {
    name: "sample_posterior",
    title: "Sample Bayesian posterior (MCMC)",
    description: "Draw Bayesian posterior samples over the FREED parameters of a PDF fit, or of a powder fit (pass build_refinement's `profile`, and `magnetic` for a nuclear + magnetic co-refinement), with an affine-invariant ensemble MCMC sampler — the full parameter distribution where refine_pdf / refine_powder give a point estimate. Run it when a refined value is not convincing: an esd as large as the value, a parameter on a bound, a strongly correlated pair, a value that moves between refinement paths at the same wR. Reports per-parameter median / 68% / 95% credible intervals, convergence diagnostics (R-hat, ESS, acceptance), sample correlations, `intervals` and `reading` (each parameter's verdict and the run read whole, as the app reads it: wait for convergence, the esds confirmed or not, a bound, a strong correlation), and — when `linearizedEsd` from a prior refine_pdf is supplied — `esdRatio` (posterior std / least-squares esd: ≈1 validates the esds, ≫1 means they were overconfident from correlation or non-Gaussianity). The default `marginalized` noise model integrates out the unknown G(r) error scale (uniform weights are not honest sigmas), so widths are meaningful. Run refine_pdf / refine_powder FIRST and seed `parameters` at the converged values. Bounded per call: if `converged` is false, pass the returned `resume` token to a follow-up call to continue the same chain.",
    inputSchema: {
      structure: anyObj, pattern: anyObj.describe("The PDF G(r), or the powder pattern"),
      parameters: anyArr.describe("RefinementParameter[] seeded at the refine_pdf / refine_powder optimum (fixed:true excludes from sampling)"),
      bindings: anyArr,
      profile: anyObj.optional().describe("Powder only: build_refinement's profile (peak shape, η, Lorentz, background basis)"),
      magnetic: anyObj.optional().describe("Powder only: the magnetic model of a nuclear + magnetic co-refinement"),
      restraints: anyArr.optional(),
      extraPhases: anyArr.optional().describe("Additional crystallographic phases (multi-phase)"),
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
      nSteps: z.number().int().min(1).max(20000).describe("Steps THIS call (ensemble: one proposal per walker each; nuts: kept draws per chain)"),
      sampler: z.enum(["ensemble", "nuts"]).optional().describe("Default ensemble (gradient-free, pool-parallel). nuts = gradient-based NUTS via the analytic gradChi2 (single-phase PDF only): far better mixing per evaluation, LM esds seed the mass matrix — pass linearizedEsd"),
      nWalkers: z.number().int().min(4).max(256).optional().describe("ensemble only; even; default max(2·nFree+2, 12)"),
      burnIn: z.number().int().min(0).optional().describe("ensemble only: steps (from chain start) excluded from summaries; default half"),
      thin: z.number().int().min(1).optional(),
      nChains: z.number().int().min(1).max(8).optional().describe("nuts only; default 4"),
      nWarmup: z.number().int().min(10).max(2000).optional().describe("nuts only: dual-averaging warmup per chain on a fresh start; default 100"),
      seed: z.number().int().optional(),
      noiseModel: z.enum(["marginalized", "fixed", "poisson", "studentT"]).optional().describe("MATCH THE DATA'S PROVENANCE — Poisson is not automatically better: raw independent counts → poisson (ensemble only; observations must be counts, no restraints); processed intensities with honest sigmas → fixed (Gaussian, w=1/σ²); outliers / imperfect model → studentT (ensemble only; heavy-tailed, see nu); unknown/unreliable error scale (e.g. PDF unit weights) → marginalized (default; scale integrated out). All models treat points as independent — for G(r) that is an approximation (Fourier-correlated neighbors)"),
      nu: z.number().min(1).max(200).optional().describe("studentT degrees of freedom; default 5"),
      priors: z.record(z.string(), z.object({
        kind: z.enum(["uniform", "normal"]),
        mu: z.number().optional(),
        sigma: z.number().optional(),
      })).optional().describe("Priors by parameter id; default uniform within bounds"),
      linearizedEsd: z.record(z.string(), z.number()).optional().describe("esds from refine_pdf, enables esdRatio"),
      resume: anyObj.optional().describe("Resume token from a previous sample_posterior call (continues the chain)"),
      includeChains: z.boolean().optional().describe("Return raw chains (token-heavy; for plotting only)"),
    },
    selectsFree: true,
    handler: tools.sample_posterior,
  },
  {
    name: "compute_partial_pdf",
    title: "Partial PDF decomposition",
    description: "Decompose the calculated G(r) for interpretation — which chemistry (element pair) or which phase makes which peak. Single phase → Faber–Ziman element-pair partials; with extraPhases → per-phase contributions. The curves sum exactly to the total calc.",
    inputSchema: {
      structure: anyObj, pattern: anyObj,
      parameters: anyArr, bindings: anyArr,
      extraPhases: anyArr.optional(),
    },
    handler: tools.compute_partial_pdf,
  },
  {
    name: "calibrate_qdamp",
    title: "Calibrate Qdamp/Qbroad from a standard",
    description: "Calibrate the instrument resolution envelope from a measured STANDARD (Ni / Si / LaB₆ — a sample with a known structure): frees only the PDF scale + Qdamp + Qbroad, holds the certified structure, and returns the calibrated constants (with esds) to carry into sample fits as fixed values.",
    inputSchema: {
      structure: anyObj.describe("The standard's certified StructureModel"),
      pattern: anyObj.describe("The standard's measured PdfPattern"),
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
      maxIterations: z.number().int().min(1).max(200).optional(),
    },
    handler: tools.calibrate_qdamp,
  },
  {
    name: "build_distortion_modes",
    title: "Build distortion-mode parameters",
    description: "Decompose a low-symmetry CHILD structure against its high-symmetry PARENT (same lattice; origin shift searched automatically) into refinable DISTORTION-MODE amplitudes — the AMPLIMODES/ISODISTORT paradigm. Modes are tagged with their Brillouin-zone star (`star`: Γ, X, H, or a literal k) from the parent centerings the child breaks, and the observed distortion is split into one frozen (order-parameter) mode per star. Use `structure`/`parameters`/`bindings` with refine_pdf or refine_powder instead of per-coordinate positions: same engine, fewer and more informative parameters (the frozen modes come free).",
    inputSchema: {
      parent: anyObj.describe("High-symmetry parent StructureModel"),
      child: anyObj.describe("Low-symmetry child StructureModel on the same lattice"),
      originShift: z.array(z.number()).length(3).optional().describe("Fractional origin shift child = parent + t; searched when omitted"),
    },
    handler: tools.build_distortion_modes,
  },
  {
    name: "build_symmetry_modes",
    title: "Enumerate symmetry modes from the space group",
    description: "Enumerate the symmetry-adapted displacement modes of a structure FROM ITS OWN SPACE GROUP — no parent/child CIF pair. Every asymmetric site contributes its symmetry-allowed shift directions, orthonormalized as whole-cell Å amplitudes seeded at 0 (activating modes never changes the curve; they enter fixed and are freed deliberately). Rigid-translation (acoustic) combinations — exactly unobservable in G(r) or |F|² — are projected out (`acousticExcluded`), so freeing every mode is always a well-posed fit. These are the symmetry-CONSERVING (Γ) modes: the same DOF as per-coordinate positions in a physically informative basis. Use `structure`/`parameters`/`bindings` with refine_pdf or refine_powder.",
    inputSchema: {
      structure: anyObj.describe("StructureModel whose own space group defines the modes"),
    },
    handler: tools.build_symmetry_modes,
  },
  {
    name: "export_bundle",
    title: "Export cross-check bundle (FullProf / GSAS-II)",
    description: "Write a refinement as the files another program needs to re-run it — the external cross-check. `target: \"fullprof\"` gives a .pcr (every phase) + XYDATA/.int data + README; `\"gsas2\"` gives one CIF per phase + .instprm + data + a GSASIIscriptable build_gpx.py (sets fit limits + background) + README. Everything goes out at its REFINED values, applied from `parameters`: structures, zero, peak shape, TOF calibration, preferred orientation, the background curve (pass `backgroundType` if not Chebyshev) and `fitRange`. Pass `result` for the esds (a tied row's from the rows it follows) and agreement factors in the CIF. Pass every other phase of a multi-phase fit as `extraPhases`: a phase that is missing (rows bound to an id that is not `structure`'s, the data's or one of `extraPhases`') stops the export, and the error names it. Pass the original instrument file as `rawInstrument`: a single-bank GSAS-II .instprm is then patched with the refined profile (all other values kept) and shipped with the untouched original. With a classic GSAS .prm as `rawInstrument`, a time-of-flight `instrument` must be what parse_instrument gives from that file now: values the file does not give (read from a record that is refused today) stop the export with the reason. A number that is not finite (in the instrument, the refined values or the data) stops it too, naming the value. Scale factors do not transfer between programs — refine them first. Returns `files` (name + text), and `notes` when its files cannot hold an isotope or an oxidation state of the model as it is: tell the user.",
    inputSchema: {
      target: z.enum(["fullprof", "gsas2"]),
      structure: anyObj.describe("StructureModel as parsed — the refined values come from `parameters`"),
      pattern: anyObj.optional().describe("PowderPattern (powder data)"),
      dataset: anyObj.optional().describe("SingleCrystalDataset (single-crystal data)"),
      parameters: anyArr.describe("Refined parameters, e.g. `parameters` from refine_powder"),
      bindings: anyArr,
      result: anyObj.optional().describe("RefinementResult from the refine call: esds + agreement for the CIF"),
      instrument: anyObj.optional(),
      extraPhases: anyArr.optional().describe("The other phases of a multi-phase fit (as loaded) — exported at their refined values. All of them, under the ids their rows have: a missing one is refused"),
      backgroundType: z.enum(["chebyshev", "cosine", "powerSeries", "linInterpolate", "logInterpolate", "polynomial"]).optional().describe("Background basis the refinement used: build_refinement's `profile.backgroundType` (default chebyshev)"),
      fitRange: z.object({ min: z.number().optional(), max: z.number().optional() }).optional().describe("Fit window used — written as FullProf excluded regions / GSAS-II limits"),
      rawInstrument: z.object({ name: z.string(), text: z.string() }).optional().describe("The original instrument file, shipped verbatim"),
      rawData: z.object({ name: z.string(), text: z.string() }).optional().describe("The original data file, shipped verbatim"),
      name: z.string().optional().describe("Base file name (default: the structure name)"),
    },
    fileObjects: ["rawInstrument", "rawData"],
    writesFiles: true,
    handler: tools.export_bundle,
  },
];
