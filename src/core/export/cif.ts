/**
 * Refined-structure **CIF / mCIF export** (Roadmap M5, "ship the results").
 *
 * Emits a crystallographic information file for a refined `StructureModel` —
 * cell, symmetry operations, atom sites (fractional coordinates, occupancy,
 * isotropic B / anisotropic U) — and, for a `MagneticModel`, the magnetic
 * (mCIF) extension with a `_atom_site_moment` loop. Values carry standard
 * uncertainties `value(su)` where the refinement supplies an esd for a field
 * with a direct parameter binding (cell, occupancy, B_iso) or a symmetry-mode
 * binding whose per-coordinate su follows from the mode axis (positions).
 *
 * The output round-trips through this project's own `parseCif` / `parseMagneticCif`
 * (see cif.test) and is written to the standard tags external tools read:
 *   - CIF core: `_cell_length_*`, `_cell_angle_*`, `_space_group_symop_operation_xyz`,
 *     `_atom_site_*` (fract, occupancy, adp_type, U_iso_or_equiv, site_symmetry_order), `_atom_site_aniso_U_*`.
 *   - mCIF: `_space_group_symop_magn_operation.xyz`, `_atom_site_moment.crystalaxis_*`.
 *
 * Conventions matched to the parser: the model stores B_iso, CIF stores
 * U_iso = B_iso / 8π²; anisotropic sites use `adp_type Uani` plus a U_11…U_23
 * loop; moments are in the crystallographic frame (μ_B along the crystal axes),
 * matching `_atom_site_moment.crystalaxis_x/y/z`.
 */

import { cifSymbols, cifTypeSymbol, lengthRows, LENGTH_TAGS, NEUTRAL_SYMBOLS_TAG, speciesRows, SPECIES_TAGS } from "@/core/export/species";
import type { AtomSite, StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { adpForOperation, rotateUAniso, uEquivalent } from "@/core/crystal/adp";
import { momentAlongAxes } from "@/core/magnetic/moment";
import type { Vec3 } from "@/core/math/types";
import { expandMagneticSupercell, magneticOrbitRepresentatives, momentAnchorPosition, type SupercellAtom } from "@/core/crystal/cellExpansion";
import { magneticCellGroup, type MagneticCellGroup } from "@/core/magnetic/supercellGroup";
import { identifyMagneticGroupAnySetting, type TransformedIdentification } from "@/core/magnetic/bnsOg";
import { magneticTypeOf } from "@/core/magnetic/magneticCell";
import { classifyPropagation, describePropagation } from "@/core/magnetic/propagation";
import { applyOperation, centringTranslations } from "@/core/crystal/symmetry";
import { siteSymmetryOrder } from "@/core/crystal/specialPositions";
import { cellVolumeEsd } from "@/core/crystal/cellEsd";
import { esdParts, vectorEsd } from "@/core/refinement/constraints";

const EIGHT_PI2 = 8 * Math.PI * Math.PI;

/** Agreement metadata written as standard `_refine_ls_*` tags. */
export interface CifRefinementMeta {
  /** Powder weighted-profile R (%), → `_refine_ls_wR_factor_obs`. */
  readonly rwp?: number;
  /** Goodness of fit, → `_refine_ls_goodness_of_fit_all`. */
  readonly gof?: number;
  /** Single-crystal R1 (fraction, e.g. 0.032), → `_refine_ls_R_factor_gt`. */
  readonly r1?: number;
  /** Single-crystal wR2 (fraction), → `_refine_ls_wR_factor_ref`. */
  readonly wr2?: number;
  /** Reflection count, → `_refine_ls_number_reflns`. */
  readonly nRef?: number;
  /** Refined-parameter count, → `_refine_ls_number_parameters`. */
  readonly nParam?: number;
  /** Restraint count, as SHELXL counts them, → `_refine_ls_number_restraints`. */
  readonly nRestraints?: number;
  /** rwp and gof are at weights from the calculated curve (the profile's `calculatedWeights`), → `_refine_ls_weighting_scheme` and `_details`. */
  readonly calculatedWeights?: true;
  /** A statement about how the fit was run (the result's `methodNote`), → `_refine_special_details`. */
  readonly specialDetails?: string;
  /** The Flack parameter with its esd, as printed (e.g. "0.435(15)"), → `_refine_ls_abs_structure_Flack`. */
  readonly flack?: string;
  /** How the Flack x was determined, → `_refine_ls_abs_structure_details`. */
  readonly absStructureDetails?: string;
}

export interface CifExportOptions {
  /** Refined parameters (with esds), to annotate values with `value(su)`. */
  readonly params?: readonly RefinementParameter[];
  /** The bindings that map those parameters onto the model fields. */
  readonly bindings?: readonly ParameterBinding[];
  /** Refinement agreement metadata written as `_refine_ls_*` tags. */
  readonly refinement?: CifRefinementMeta;
  /** The file goes with X-ray data: its type symbols name neutral atoms (species.ts). An mCIF's never do. */
  readonly xray?: boolean;
  /** `data_` block name. Defaults to a sanitized structure name. */
  readonly blockName?: string;
  /**
   * Standard BNS symbol for the magnetic block (`_space_group_magn.name_BNS`).
   * Absent, a k = 0 model's group is named from its operations when they match
   * a tabulated group (BNS and OG name and number).
   */
  readonly magneticLabel?: string;
}

/** Per-field standard uncertainties recovered from the refined parameters. */
export interface EsdMap {
  readonly cell: Partial<Record<keyof UnitCell, number>>;
  readonly bIso: Map<string, number>;
  readonly occ: Map<string, number>;
  /** site label → [σx, σy, σz] on the fractional coordinates. */
  readonly pos: Map<string, [number, number, number]>;
  /** site label → the su of U11, U22, U33, U12, U13, U23, from the refined U modes (taken as independent). */
  readonly uAniso: Map<string, [number, number, number, number, number, number]>;
}

/**
 * Recover per-field esds from the refined parameters + bindings. Direct bindings
 * (cell, B_iso, occupancy) map one-to-one; a `positionShift` mode contributes
 * axis_i·σ to each coordinate. Modes that follow one refined row, by ties, add
 * before they are squared; modes that refine on their own are summed in
 * quadrature (their correlation ignored: the common single-mode-exact
 * approximation). Anisotropic-U component esds are not propagated (emitted
 * without su).
 */
export function buildEsdMap(params: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): EsdMap {
  const byId = new Map(params.map((p) => [p.id, p]));
  const cell: Partial<Record<keyof UnitCell, number>> = {};
  const bIso = new Map<string, number>();
  const occ = new Map<string, number>();
  // Rows that follow one refined row move a site together: their parts add before they are squared (vectorEsd).
  const partsOf = esdParts(params, Object.fromEntries(params.map((p) => [p.id, p.esd])));
  type Moves = { axis: readonly number[]; parts: ReturnType<typeof partsOf> }[];
  const moves = new Map<string, Moves>();
  const bends = new Map<string, Moves>();
  const push = (to: Map<string, Moves>, key: string, axis: readonly number[], id: string): void => { (to.get(key) ?? to.set(key, []).get(key)!).push({ axis, parts: partsOf(id) }); };

  for (const b of bindings) {
    const p = byId.get(b.parameterId);
    // A tied row that carries an esd (its leader's, scaled) gives its site one, as SHELXL's Ga1 occupancy 0.156(2) under 21/−21.
    // A row edited since the fit carries NaN (esdsForDerived): it, and what it moves, are written without an su.
    // Held or free: an edited row is edited.
    if (!p || p.esd === undefined || (!Number.isNaN(p.esd) && ((p.fixed && !p.expression) || !(p.esd > 0)))) continue;
    const e = p.esd;
    if (b.kind === "cellLength" || b.kind === "cellAngle") {
      if (b.targetKey) cell[b.targetKey as keyof UnitCell] = e;
    } else if (b.kind === "bIso" && b.targetKey) {
      bIso.set(b.targetKey, e);
    } else if (b.kind === "occupancy" && b.targetKey) {
      occ.set(b.targetKey, e);
    } else if (b.kind === "positionShift" && b.targetKey && b.axis) {
      push(moves, b.targetKey, b.axis, p.id);
    } else if (b.kind === "uAniso" && b.targetKey && b.uBasis) {
      push(bends, b.targetKey, b.uBasis, p.id);
    }
  }
  const pos = new Map<string, [number, number, number]>();
  for (const [k, v] of moves) pos.set(k, vectorEsd(3, v) as [number, number, number]);
  const uAniso = new Map<string, [number, number, number, number, number, number]>();
  for (const [k, v] of bends) uAniso.set(k, vectorEsd(6, v) as [number, number, number, number, number, number]);
  return { cell, bIso, occ, pos, uAniso };
}

/** An atom row that is a copy of a parent site: placed by a parent operation's rotation, in a cell of `n` parent cells (1, 1, 1: the parent cell). */
interface SiteCopy {
  readonly label: string;
  readonly parent: string;
  readonly rotation?: SymmetryOperation["rotation"];
}

/** The parent sites' bindings as they move their copies: a shift R·axis/n, a U tensor R·U·Rᵀ, the occupancy and B as they are. */
function copyBindings(bindings: readonly ParameterBinding[], copies: readonly SiteCopy[], cell: UnitCell, n: Vec3 = [1, 1, 1]): ParameterBinding[] {
  return copies.flatMap(({ label, parent, rotation: R }) => bindings.filter((b) => b.targetKey === parent && b.kind !== "cellLength" && b.kind !== "cellAngle").map((b) => ({
    ...b,
    targetKey: label,
    ...(b.axis ? { axis: [0, 1, 2].map((i) => (R ? R[i]![0]! * b.axis![0]! + R[i]![1]! * b.axis![1]! + R[i]![2]! * b.axis![2]! : b.axis![i]!) / n[i]!) as unknown as Vec3 } : {}),
    ...(b.uBasis && R ? { uBasis: rotateUAniso(b.uBasis, R, cell) } : {}),
  })));
}

/** The parent operation that places a site at `position` (fractional, modulo a cell); undefined when none does. */
function placingOperation(ops: readonly SymmetryOperation[], from: Vec3, position: Vec3): SymmetryOperation | undefined {
  return ops.find((o) => applyOperation(o, from).every((x, i) => {
    const d = x - position[i]!;
    return Math.abs(d - Math.round(d)) < 1e-6;
  }));
}

/**
 * Format `value(su)` in the IUCr convention: the su to two significant figures,
 * the value to the same decimal place. Falls back to fixed decimals when no
 * (positive, finite) su is available.
 */
export function formatWithEsd(value: number, esd: number | undefined, decimals: number): string {
  if (esd === undefined || !Number.isFinite(esd) || esd <= 0) return value.toFixed(decimals);
  // The convention SHELXL and the IUCr follow: two significant figures of the su
  // when they read 10–19 in the last places, one otherwise (0.4293(9), 0.2400(10)).
  let d = -Math.floor(Math.log10(esd)) + 1;
  if (d < 0) d = 0;
  let su = Math.round(esd * 10 ** d);
  if (su >= 20) {
    // One figure (a su of 9.5–9.9 rounds to 10: two figures again, which the convention allows).
    d = Math.max(0, d - 1);
    su = Math.round(esd * 10 ** d);
  }
  return `${value.toFixed(d)}(${su})`;
}

const sanitizeBlock = (name: string): string => name.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "structure";

/** Cell volume V = abc·√(1 − Σcos² + 2∏cos) (Å³). */
export function cellVolume(cell: UnitCell): number {
  const rad = (a: number): number => Math.cos((a * Math.PI) / 180);
  const ca = rad(cell.alpha);
  const cb = rad(cell.beta);
  const cg = rad(cell.gamma);
  return cell.a * cell.b * cell.c * Math.sqrt(Math.max(0, 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg));
}


function loop(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = ["loop_", ...headers.map((h) => `  ${h}`)];
  for (const r of rows) lines.push("  " + r.join(" "));
  return lines.join("\n");
}

const SPECIES_COMMENT = "# What the type symbols above do not say (isotopes, or the charges of X-ray data); read by MATERIA.";
const tags = (names: readonly string[]): string[] => names.map((n) => `_${n}`);

/**
 * The atom-site loop, the species its type symbols leave out and, when any site
 * is anisotropic, the aniso-U loop. Each atom's row states the order of its site
 * symmetry under `ops`, the operations the file lists: an atom counted off a
 * special position, or split about it, is then no rounded one when the file is
 * read back (specialPositions.ts), and keeps the count its occupancy goes with.
 */
function atomSiteBlocks(structure: StructureModel, ops: readonly SymmetryOperation[], esd: EsdMap, xray = false): string {
  const rule = cifSymbols(xray);
  const disordered = structure.sites.some((s) => s.disorder);
  const siteRows = structure.sites.map((s) => {
    const pe = esd.pos.get(s.label);
    const uIso = s.adp.kind === "isotropic" ? s.adp.bIso / EIGHT_PI2 : uEquivalent(s.adp.uAniso, structure.cell);
    // esd(U_iso) = esd(B_iso) / 8π²; only isotropic sites carry a B esd.
    const bEsd = s.adp.kind === "isotropic" ? esd.bIso.get(s.label) : undefined;
    return [
      s.label,
      cifTypeSymbol(s, rule),
      formatWithEsd(s.position[0], pe?.[0], 5),
      formatWithEsd(s.position[1], pe?.[1], 5),
      formatWithEsd(s.position[2], pe?.[2], 5),
      formatWithEsd(s.occupancy, esd.occ.get(s.label), 4),
      s.adp.kind === "isotropic" ? "Uiso" : "Uani",
      formatWithEsd(uIso, bEsd === undefined ? undefined : bEsd / EIGHT_PI2, 5),
      String(siteSymmetryOrder(ops, s.position)),
      // SHELXL's PART, when any site is disordered: the assembly and the alternative ("." for an ordered site).
      ...(disordered ? [s.disorder?.assembly || ".", s.disorder ? String(s.disorder.group) : "."] : []),
    ];
  });
  const sites = loop(
    [
      "_atom_site_label",
      "_atom_site_type_symbol",
      "_atom_site_fract_x",
      "_atom_site_fract_y",
      "_atom_site_fract_z",
      "_atom_site_occupancy",
      "_atom_site_adp_type",
      "_atom_site_U_iso_or_equiv",
      "_atom_site_site_symmetry_order",
      ...(disordered ? ["_atom_site_disorder_assembly", "_atom_site_disorder_group"] : []),
    ],
    siteRows,
  );
  const species = speciesRows(structure.sites, rule);
  const lengths = xray ? [] : lengthRows(structure.sites, rule);
  const atomLoop = [
    sites,
    ...(species.length > 0 ? [`${SPECIES_COMMENT}\n${loop(tags(SPECIES_TAGS), species)}`] : []),
    ...(lengths.length > 0 ? [loop(tags(LENGTH_TAGS), lengths)] : []),
  ].join("\n\n");

  const aniso = structure.sites.filter((s) => s.adp.kind === "anisotropic");
  if (aniso.length === 0) return atomLoop;
  const anisoLoop = loop(
    [
      "_atom_site_aniso_label",
      "_atom_site_aniso_U_11",
      "_atom_site_aniso_U_22",
      "_atom_site_aniso_U_33",
      "_atom_site_aniso_U_12",
      "_atom_site_aniso_U_13",
      "_atom_site_aniso_U_23",
    ],
    aniso.map((s) => {
      const u = (s.adp as { uAniso: readonly number[] }).uAniso;
      const su = esd.uAniso.get(s.label);
      return [s.label, ...u.map((v, i) => formatWithEsd(v, su?.[i], 5))];
    }),
  );
  return `${atomLoop}\n\n${anisoLoop}`;
}

/**
 * The cell's esds to print: the refined cell's, else the structure file's
 * (SHELXL's ZERR, a CIF's su) for a cell held fixed, and the volume's from
 * them, the lattice's equal lengths and angles moving together.
 */
export function cellEsdsOf(structure: StructureModel, esd: EsdMap): { readonly cell: Partial<Record<keyof UnitCell, number>>; readonly volume?: number } {
  const cell = Object.keys(esd.cell).length > 0 ? esd.cell : structure.cellSu ?? {};
  const volume = cellVolumeEsd(structure.cell, cell, structure.spaceGroup.operations);
  return { cell, ...(volume !== undefined ? { volume } : {}) };
}

function cellBlock(cell: UnitCell, e: ReturnType<typeof cellEsdsOf>): string {
  return [
    `_cell_length_a    ${formatWithEsd(cell.a, e.cell.a, 5)}`,
    `_cell_length_b    ${formatWithEsd(cell.b, e.cell.b, 5)}`,
    `_cell_length_c    ${formatWithEsd(cell.c, e.cell.c, 5)}`,
    `_cell_angle_alpha ${formatWithEsd(cell.alpha, e.cell.alpha, 4)}`,
    `_cell_angle_beta  ${formatWithEsd(cell.beta, e.cell.beta, 4)}`,
    `_cell_angle_gamma ${formatWithEsd(cell.gamma, e.cell.gamma, 4)}`,
    `_cell_volume      ${formatWithEsd(cellVolume(cell), e.volume, 4)}`,
  ].join("\n");
}

function symmetryBlock(structure: StructureModel): string {
  const sg = structure.spaceGroup;
  const head: string[] = [];
  if (sg.hermannMauguin) head.push(`_symmetry_space_group_name_H-M  '${sg.hermannMauguin}'`);
  if (sg.number !== undefined) head.push(`_symmetry_Int_Tables_number    ${sg.number}`);
  const ops = sg.operations.length > 0 ? sg.operations : [{ xyz: "x,y,z" }];
  const symLoop = loop(["_space_group_symop_operation_xyz"], ops.map((o) => [`'${o.xyz}'`]));
  return [...head, symLoop].join("\n");
}

/** Which weights the agreement factors above it have, with the profile's `calculatedWeights` on (pointSelection.ts `curveSigma`). */
const CALCULATED_WEIGHTS_DETAILS = [
  "The wR factor and the goodness of fit above have weights from the calculated",
  "curve, as the fit had: w = 1/max(y_calc, 1), in counts; a point more than",
  "5 x sqrt(max(y_calc, 1)) from the curve has w = 1/sigma^2 of its observed count.",
].join("\n");

function refinementBlock(meta: CifRefinementMeta | undefined): string {
  if (!meta) return "";
  const lines: string[] = [];
  if (meta.nRef !== undefined) lines.push(`_refine_ls_number_reflns      ${meta.nRef}`);
  if (meta.nParam !== undefined) lines.push(`_refine_ls_number_parameters  ${meta.nParam}`);
  if (meta.nRestraints !== undefined) lines.push(`_refine_ls_number_restraints  ${meta.nRestraints}`);
  if (meta.flack !== undefined) lines.push(`_refine_ls_abs_structure_Flack ${meta.flack}`);
  if (meta.absStructureDetails !== undefined) lines.push(`_refine_ls_abs_structure_details\n;\n${meta.absStructureDetails}\n;`);
  if (meta.rwp !== undefined) lines.push(`_refine_ls_wR_factor_obs      ${(meta.rwp / 100).toFixed(4)}`);
  if (meta.r1 !== undefined) lines.push(`_refine_ls_R_factor_gt        ${meta.r1.toFixed(4)}`);
  if (meta.wr2 !== undefined) lines.push(`_refine_ls_wR_factor_ref      ${meta.wr2.toFixed(4)}`);
  if (meta.gof !== undefined) lines.push(`_refine_ls_goodness_of_fit_all ${meta.gof.toFixed(3)}`);
  if (meta.calculatedWeights) lines.push(`_refine_ls_weighting_scheme   calc\n_refine_ls_weighting_details\n;\n${CALCULATED_WEIGHTS_DETAILS}\n;`);
  if (meta.specialDetails !== undefined) lines.push(`_refine_special_details\n;\n${meta.specialDetails}\n;`);
  return lines.join("\n");
}

const HEADER = "# Generated by the Web Refinement Workbench";

/**
 * Serialize a refined `StructureModel` to CIF text. Pass `params` + `bindings`
 * from the refinement to attach standard uncertainties; pass `refinement` to
 * record agreement factors.
 */
export function structureToCif(structure: StructureModel, opts: CifExportOptions = {}): string {
  const esd = buildEsdMap(opts.params ?? [], opts.bindings ?? []);
  const block = sanitizeBlock(opts.blockName ?? structure.name);
  const parts = [
    HEADER,
    `data_${block}`,
    `_pd_phase_name  '${structure.name}'`,
    cellBlock(structure.cell, cellEsdsOf(structure, esd)),
    symmetryBlock(structure),
    refinementBlock(opts.refinement),
    ...(opts.xray ? [`_${NEUTRAL_SYMBOLS_TAG}  yes`] : []),
    atomSiteBlocks(structure, structure.spaceGroup.operations, esd, opts.xray),
  ].filter((s) => s.length > 0);
  return parts.join("\n\n") + "\n";
}


function momentLoop(structure: StructureModel, magnetic: MagneticModel): string {
  const rows = magnetic.moments.map((m) => {
    const c = momentAlongAxes(structure.cell, m).components;
    return [m.siteLabel, c[0].toFixed(4), c[1].toFixed(4), c[2].toFixed(4)];
  });
  const main = loop(
    [
      "_atom_site_moment.label",
      "_atom_site_moment.crystalaxis_x",
      "_atom_site_moment.crystalaxis_y",
      "_atom_site_moment.crystalaxis_z",
    ],
    rows,
  );
  // Two-arm k (no finite supercell written, or an incommensurate k): the
  // moment loop above holds the COSINE amplitude of the modulation
  // m(n) = Mcos·cos(2πk·n) + Msin·sin(2πk·n); the sine amplitudes have no
  // standard tag outside the (3+1)D magnetic-superspace dictionary, so they
  // are recorded as comments a reader can act on rather than silently lost.
  const sinRows = magnetic.moments
    .filter((m) => m.sinComponents && m.sinComponents.some((c) => Math.abs(c) > 1e-9))
    .map((m) => {
      const s = momentAlongAxes(structure.cell, m).sinComponents!;
      return `#   ${m.siteLabel}  ${s[0].toFixed(4)}  ${s[1].toFixed(4)}  ${s[2].toFixed(4)}`;
    });
  if (sinRows.length === 0) return main;
  return [
    main,
    "# Fourier sine (quadrature) amplitudes, crystal axes (µ_B), of the two-arm",
    "# modulation m(n) = Mcos·cos(2πk·n) + Msin·sin(2πk·n); Mcos is the loop above.",
    ...sinRows,
  ].join("\n");
}

/**
 * The magCIF dictionary's names of an identified magnetic group: the BNS
 * symbol and number of its standard setting, then the OG ones. When the
 * operations are in another setting, a comment gives the transformation.
 */
function magneticGroupNames(id: TransformedIdentification): string[] {
  return [
    `_space_group_magn.name_BNS  "${id.identity.bnsSymbol}"`,
    `_space_group_magn.number_BNS  ${id.identity.bnsNumber}`,
    `_space_group_magn.name_OG  "${id.identity.ogSymbol}"`,
    `_space_group_magn.number_OG  ${id.identity.ogNumber}`,
    ...(id.direct ? [] : [`# standard BNS setting reached by the transformation ${id.transformation}`]),
  ];
}

/**
 * Magnetic (BNS) symmetry-operation loop, when the space group carries them.
 * `name`: name the group from the operations when no label is given (k = 0:
 * the operations are a magnetic space group of the parent cell; at an
 * incommensurate k they are not, so it is left unnamed). `parentName`: write
 * the parent group's H-M name here (off when a provenance block already does).
 */
function magneticSymopBlock(structure: StructureModel, magnetic: MagneticModel, label: string | undefined, name: boolean, parentName = true): string {
  // The magnetic operations are the model's own subgroup ops when it carries
  // them (an in-app model built by buildMagneticModel refines in a subgroup of
  // the parent nuclear group — writing the parent ops would claim the wrong
  // symmetry); a loaded mCIF's structure ops ARE its magnetic ops, so the
  // fallback is equivalent there. An op with no explicit BNS flag is a unitary
  // (+1) magnetic op, not a non-op: filtering on `timeReversal !== undefined`
  // used to drop every unflagged op, so a magnetic model built on a
  // nuclear-CIF structure exported an empty loop that external tools read as
  // P1. Genuine −1 operations keep their sign; everything else defaults to +1.
  const ops = magnetic.operations ?? structure.spaceGroup.operations;
  const head: string[] = [];
  const id = !label && name && ops.length > 0 ? identifyMagneticGroupAnySetting(ops) : null;
  if (label) head.push(`_space_group_magn.name_BNS  "${label}"`);
  else if (id) head.push(...magneticGroupNames(id));
  if (structure.spaceGroup.hermannMauguin && !label && parentName) head.push(`_parent_space_group.name_H-M_alt  "${structure.spaceGroup.hermannMauguin}"`);
  if (ops.length === 0) return head.join("\n");
  const opLoop = loop(
    ["_space_group_symop_magn_operation.id", "_space_group_symop_magn_operation.xyz"],
    ops.map((o, i) => [`${i + 1}`, `"${o.xyz},${o.timeReversal === -1 ? "-1" : "+1"}"`]),
  );
  return [...head, opLoop].join("\n");
}

/**
 * An orbit row: the site at another member of its parent orbit, with its ADP as
 * seen by the parent operation that carries the site there (U′ = R·U·Rᵀ, the
 * same tensor the app's own expansion gives that atom). Copied unrotated, an
 * anisotropic tensor would be wrong at every orbit reached through a rotation.
 * A position no parent operation reaches (a moment anchor stored off the orbit)
 * keeps the site's tensor as it is.
 */
function orbitRow(base: AtomSite, label: string, position: Vec3, nuclearOps: readonly SymmetryOperation[], cell: UnitCell): AtomSite {
  const op = placingOperation(nuclearOps, base.position, position);
  return { ...base, label, position, ...(op ? { adp: adpForOperation(base.adp, op.rotation, cell) } : {}) };
}

/**
 * Split-orbit moments (`orbitIndex` ≥ 2) anchor at an orbit-representative
 * position, not the asymmetric-unit site — written as-is, the moment loop would
 * repeat one site label with different implied positions and no reader could
 * resolve it. Emit each split orbit as its own atom-site row (label suffixed
 * `_oN`, at the orbit position) and point its moment row at that label — the
 * same convention GSAS-II uses for orbit-split magnetic sites (e.g. the
 * Mn1_0/Mn1_1 of the Mn₃Ga golden data).
 *
 * The same holds for a split orbit that carries NO moment — a non-magnetic atom
 * (Ga in Mn₃Ga) or a magnetic orbit whose moment the group forbids. The file's
 * operations are the magnetic group's, so a reader expanding it (MOTIF,
 * FullProf, VESTA, ISOCIF, this app's parser) rebuilds only the orbits that
 * have a row: every orbit of every site gets one, at the orbit position the
 * viewer uses ({@link magneticOrbitRepresentatives}), labelled `_oN` like the
 * moment-carrying ones. A moment-free orbit has no `_atom_site_moment` row
 * (the magCIF convention: an atom absent from the moment loop carries no moment).
 */
function withOrbitSites(
  structure: StructureModel,
  magnetic: MagneticModel,
): { structure: StructureModel; magnetic: MagneticModel; copies: readonly SiteCopy[] } {
  const nuclearOps = structure.spaceGroup.operations;
  const magneticOps = magnetic.operations ?? structure.spaceGroup.operations;
  const extra: AtomSite[] = [];
  const copies: SiteCopy[] = [];
  const add = (base: AtomSite, label: string, position: Vec3): void => {
    if (extra.some((s) => s.label === label)) return;
    extra.push(orbitRow(base, label, position, nuclearOps, structure.cell));
    const op = placingOperation(nuclearOps, base.position, position);
    copies.push({ label, parent: base.label, ...(op ? { rotation: op.rotation } : {}) });
  };
  const moments = magnetic.moments.map((m) => {
    if (!m.orbitIndex || m.orbitIndex <= 1) return m;
    const base = structure.sites.find((s) => s.label === m.siteLabel);
    if (!base) return m;
    const label = `${m.siteLabel}_o${m.orbitIndex}`;
    // Re-derived from the site as refined, so the exported orbit row sits where
    // the viewer draws it rather than where the model was first built.
    const position = momentAnchorPosition(nuclearOps, magneticOps, base.position, m.orbitIndex, m.position);
    add(base, label, position);
    return { ...m, siteLabel: label };
  });
  // Then the split orbits with no moment entry, site by site, after the rows
  // above (so a file that already listed every orbit is written unchanged).
  for (const base of structure.sites) {
    magneticOrbitRepresentatives(nuclearOps, magneticOps, base.position).forEach((position, i) => {
      if (i === 0) return; // orbit 1 is the asymmetric-unit row itself
      add(base, `${base.label}_o${i + 1}`, position);
    });
  }
  if (extra.length === 0) return { structure, magnetic, copies };
  return {
    structure: { ...structure, sites: [...structure.sites, ...extra] },
    magnetic: { ...magnetic, moments },
    copies,
  };
}

/** Format a value in [0,1) as a compact fraction ("0", "1/2", "1/3", …). */
function fraction(v: number): string {
  if (Math.abs(v - Math.round(v)) < 1e-6) return String(Math.round(v));
  for (let d = 2; d <= 12; d++) {
    const num = v * d;
    if (Math.abs(num - Math.round(num)) < 1e-4) return `${Math.round(num)}/${d}`;
  }
  return v.toFixed(4);
}

/** The child (magnetic-cell) basis transform for a diagonal supercell N, e.g.
 *  N = (1,1,2) → "a,b,2c". */
function childTransform(n: readonly [number, number, number]): string {
  return ["a", "b", "c"].map((ax, i) => (n[i] === 1 ? ax : `${n[i]}${ax}`)).join(",");
}

/**
 * BCS-style provenance for a magnetic supercell: the parent (nuclear) space
 * group, the propagation vector k as a `_parent_propagation_vector` loop, and
 * the parent→child (supercell) basis transform. This records what the enlarged
 * cell derives from, so the mCIF is not just an anonymous P1 supercell.
 */
function supercellProvenance(structure: StructureModel, k: Vec3, n: readonly [number, number, number]): string {
  const lines: string[] = [];
  if (structure.spaceGroup.hermannMauguin) {
    lines.push(`_parent_space_group.name_H-M_alt  "${structure.spaceGroup.hermannMauguin}"`);
  }
  if (structure.spaceGroup.number !== undefined) {
    lines.push(`_parent_space_group.IT_number     ${structure.spaceGroup.number}`);
  }
  lines.push(`_parent_space_group.child_transform_Pp_abc  '${childTransform(n)};0,0,0'`);
  const kLoop = loop(
    ["_parent_propagation_vector.id", "_parent_propagation_vector.kxkykz"],
    [["k1", `[${fraction(k[0])} ${fraction(k[1])} ${fraction(k[2])}]`]],
  );
  return [...lines, kLoop].join("\n");
}

/**
 * One component of an irrational k, written so that reading it back gives the
 * same double: JavaScript's shortest round-trip decimal (at most 17 significant
 * digits), in fixed notation (no exponent) for a CIF reader.
 */
function kComponent(v: number): string {
  if (Number.isInteger(v)) return String(v === 0 ? 0 : v);
  const s = String(v);
  if (!/e/i.test(s)) return s;
  // |v| < 1e-6: fixed notation with the digits of the 17-significant-digit form.
  return v.toFixed(Math.min(100, 16 - Math.floor(Math.log10(Math.abs(v)))));
}

/**
 * Provenance for an incommensurate structure written in its parent cell: the
 * parent space group and k in the same `_parent_propagation_vector` loop the
 * supercell files use (decimal components that round-trip the double). No
 * child transform: the cell written is the parent cell. This is not a (3+1)D
 * magnetic-superspace description.
 */
function incommensurateProvenance(structure: StructureModel, k: Vec3): string {
  const lines: string[] = [];
  if (structure.spaceGroup.hermannMauguin) {
    lines.push(`_parent_space_group.name_H-M_alt  "${structure.spaceGroup.hermannMauguin}"`);
  }
  if (structure.spaceGroup.number !== undefined) {
    lines.push(`_parent_space_group.IT_number     ${structure.spaceGroup.number}`);
  }
  const kLoop = loop(
    ["_parent_propagation_vector.id", "_parent_propagation_vector.kxkykz"],
    [["k1", `[${kComponent(k[0])} ${kComponent(k[1])} ${kComponent(k[2])}]`]],
  );
  return [...lines, kLoop].join("\n");
}

/**
 * Magnetic symmetry of the magnetic cell in the two magCIF loops: the coset
 * representatives, then the centering translations of the cell with anti-
 * translations marked −1 (identity first). The group is named when its
 * operations match a tabulated group (types I–IV) in some setting; otherwise
 * its name is left out and the operations — which are complete — speak for
 * themselves.
 */
function magneticCellSymmetryBlock(group: MagneticCellGroup, n: readonly [number, number, number]): string {
  const head: string[] = [];
  const id = identifyMagneticGroupAnySetting(group.operations);
  if (id) {
    head.push(...magneticGroupNames(id));
  } else {
    // The type from the group itself: only anti-translations make it type IV (a two-arm k's group has none).
    const anti = group.centerings.filter((c) => (c.timeReversal ?? 1) === -1).length;
    const type = magneticTypeOf(group.operations);
    const kind = type === 4
      ? `${anti} anti-translation${anti === 1 ? "" : "s"}, i.e. time-reversed: a black-and-white lattice, BNS type IV`
      : `no anti-translation: BNS type ${type === 3 ? "III" : type === 2 ? "II" : "I"}`;
    head.push(
      `# Magnetic space group of the ${childTransform(n)} magnetic cell: ${group.representatives.length} coset representatives ×`,
      `# ${group.centerings.length} centering translations (${kind}).`,
      `# It matches no tabulated group in the settings this app searches; the operations below are complete.`,
    );
  }
  const fmt = (o: SymmetryOperation): string => `"${o.xyz},${(o.timeReversal ?? 1) === -1 ? "-1" : "+1"}"`;
  const opLoop = loop(
    ["_space_group_symop_magn_operation.id", "_space_group_symop_magn_operation.xyz"],
    group.representatives.map((o, i) => [`${i + 1}`, fmt(o)]),
  );
  const centLoop = loop(
    ["_space_group_symop_magn_centering.id", "_space_group_symop_magn_centering.xyz"],
    group.centerings.map((o, i) => [`${i + 1}`, fmt(o)]),
  );
  return [...head, opLoop, centLoop].join("\n");
}

/**
 * mCIF for a commensurate k ≠ 0 magnetic structure, written in its magnetic
 * supercell (the smallest cell in which k is a reciprocal-lattice point) AND in
 * that cell's magnetic space group: the atoms and moments are expanded through
 * the viewer's own expansion, the Shubnikov group of the expanded arrangement is
 * recovered from it ({@link magneticCellGroup} — parent operations in the
 * supercell basis, parent translations inside the cell as centering or anti-
 * translations, each kept only if it maps every atom and moment onto itself),
 * and only the asymmetric unit is written. External readers (VESTA, Bilbao,
 * GSAS-II) and the app's own parser rebuild the identical structure from the
 * operations. The parent group + k are kept as provenance.
 */
function mcifSupercell(
  structure: StructureModel,
  magnetic: MagneticModel,
  sup: NonNullable<ReturnType<typeof expandMagneticSupercell>>,
  k: Vec3,
  block: string,
  opts: CifExportOptions,
): string {
  const group = magneticCellGroup(structure, sup);
  // Labels: an orbit that is the only one from its parent site keeps the site's
  // label; a parent orbit the magnetic group splits gets _1, _2, … (the
  // GSAS-II convention for orbit-split magnetic sites).
  const byParent = new Map<string, SupercellAtom[]>();
  for (const a of group.asymmetricUnit) {
    const key = a.parentLabel ?? a.site.label;
    const list = byParent.get(key);
    if (list) list.push(a);
    else byParent.set(key, [a]);
  }
  const labelOf = new Map<SupercellAtom, string>();
  for (const [parent, list] of byParent) list.forEach((a, i) => labelOf.set(a, list.length === 1 ? parent : `${parent}_${i + 1}`));
  // The file's esds of the parent cell are the parent's: scaled below, not written as given.
  const { cellSu: _parentSu, ...parent } = structure;
  // Each atom of the cell is a parent site's copy: its U turned with it, and the parent rows' esds turned and, along an enlarged axis, divided.
  const site = new Map(structure.sites.map((s) => [s.label, s]));
  const copies = group.asymmetricUnit.map((a): SiteCopy => {
    const from = a.parentLabel ?? a.site.label;
    const op = placingOperation(structure.spaceGroup.operations, site.get(from)!.position, a.site.position.map((x, i) => x * sup.n[i]!) as unknown as Vec3);
    return { label: labelOf.get(a)!, parent: from, ...(op ? { rotation: op.rotation } : {}) };
  });
  const bindings = opts.bindings ?? [];
  const esd = buildEsdMap(opts.params ?? [], copyBindings(bindings, copies, structure.cell, sup.n));
  // n parent lengths have n times the esd; the volume's comes from the parent, whose lattice says which lengths move together.
  const parentCell = cellEsdsOf(structure, buildEsdMap(opts.params ?? [], bindings));
  const scaled = { a: sup.n[0], b: sup.n[1], c: sup.n[2], alpha: 1, beta: 1, gamma: 1 };
  const cellEsds: ReturnType<typeof cellEsdsOf> = {
    cell: Object.fromEntries((Object.entries(parentCell.cell) as [keyof UnitCell, number][]).map(([key, e]) => [key, e * scaled[key]])),
    ...(parentCell.volume !== undefined ? { volume: parentCell.volume * sup.n[0] * sup.n[1] * sup.n[2] } : {}),
  };
  const supStructure: StructureModel = {
    ...parent,
    cell: sup.cell,
    sites: group.asymmetricUnit.map((a, i) => ({ ...a.site, label: labelOf.get(a)!, adp: copies[i]!.rotation ? adpForOperation(a.site.adp, copies[i]!.rotation!, structure.cell) : a.site.adp })),
    spaceGroup: { operations: group.operations },
  };
  const supMagnetic: MagneticModel = {
    ...magnetic,
    propagation: [[0, 0, 0]],
    operations: group.operations,
    moments: group.asymmetricUnit
      .filter((a) => a.moment)
      .map((a) => ({
        siteLabel: labelOf.get(a)!,
        frame: "crystallographic" as const,
        components: a.moment!,
        ...(a.formFactorId ? { formFactorId: a.formFactorId } : {}),
      })),
  };
  const parts = [
    HEADER,
    `data_${block}`,
    `_pd_phase_name  '${structure.name}'`,
    supercellProvenance(structure, k, sup.n),
    cellBlock(supStructure.cell, cellEsds),
    magneticCellSymmetryBlock(group, sup.n),
    refinementBlock(opts.refinement),
    atomSiteBlocks(supStructure, group.operations, esd),
    momentLoop(supStructure, supMagnetic),
  ].filter((s) => s.length > 0);
  return parts.join("\n\n") + "\n";
}

/**
 * Serialize a refined `StructureModel` + `MagneticModel` to mCIF text: the CIF
 * core plus the magnetic (BNS) symmetry operations and the `_atom_site_moment`
 * loop (crystallographic frame, μ_B).
 *
 * For a commensurate propagation vector k ≠ 0 the structure is written in its
 * magnetic supercell (e.g. 1×1×2 for k = (0,0,½)) in the magnetic space group
 * of that cell — coset representatives + centering/anti-translations and the
 * asymmetric unit only — so the exported cell, symmetry and moment directions
 * match the app's 3D view instead of an unmodulated 1×1×1 parent cell or a P1
 * atom list. For k = 0 the parent cell is written directly in the chosen
 * magnetic subgroup. For an incommensurate k (any component incommensurate,
 * e.g. (−0.214, ½, 0.457): no finite supercell exists) the parent cell is written with
 * the parent group and k in the `_parent_propagation_vector` loop (decimal
 * components that round-trip), not as a (3+1)D superspace description.
 */
export function magneticStructureToMcif(
  structure: StructureModel,
  magnetic: MagneticModel,
  opts: CifExportOptions = {},
): string {
  const block = sanitizeBlock(opts.blockName ?? structure.name);
  const k = magnetic.propagation[0] ?? [0, 0, 0];

  const cls = classifyPropagation(k, { centrings: centringTranslations(structure.spaceGroup.operations) });
  const incommensurate = cls.kind === "incommensurate";
  // An incommensurate k — in ANY component, e.g. MnWO₄'s (−0.214, ½, 0.457) —
  // has no finite magnetic cell, so it never takes the supercell path:
  // `expandMagneticSupercell` sizes the box per component and would otherwise
  // double b for the ½ and freeze the modulation at one point.
  const sup = incommensurate ? null : expandMagneticSupercell(structure, magnetic);
  if (sup) return mcifSupercell(structure, magnetic, sup, k, block, opts);

  const aug = withOrbitSites(structure, magnetic);
  const bindings = opts.bindings ?? [];
  const esd = buildEsdMap(opts.params ?? [], [...bindings, ...copyBindings(bindings, aug.copies, structure.cell)]);
  const parts = [
    HEADER,
    `# propagation vector k = (${k[0]}, ${k[1]}, ${k[2]}) — ${describePropagation(cls)}`,
    ...(incommensurate
      ? ["# Incommensurate k: no finite magnetic supercell exists, so the parent cell is written with",
         "# the Fourier modulation amplitudes; a (3+1)D magnetic-superspace description is not emitted."]
      : []),
    `data_${block}`,
    `_pd_phase_name  '${structure.name}'`,
    incommensurate ? incommensurateProvenance(structure, k) : "",
    cellBlock(structure.cell, cellEsdsOf(structure, esd)),
    // The incommensurate provenance above already names the parent group.
    magneticSymopBlock(structure, magnetic, opts.magneticLabel, cls.kind === "zero", !incommensurate),
    refinementBlock(opts.refinement),
    atomSiteBlocks(aug.structure, magnetic.operations ?? structure.spaceGroup.operations, esd),
    momentLoop(structure, aug.magnetic),
  ].filter((s) => s.length > 0);
  return parts.join("\n\n") + "\n";
}
