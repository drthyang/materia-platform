/**
 * CIF reader for structures: unit cell, space-group symmetry operations, and
 * atom sites. Reads CIF 1.1 syntax as a token stream — comments, quoted
 * strings, semicolon text fields, values on the line after their tag, loop rows
 * that wrap or share a line — and the esd-in-parentheses notation (e.g.
 * "5.41317(8)", the esd is dropped). Unknown items are ignored.
 */

import type { AtomSite, SpaceGroup, StructureModel, SymmetryOperation, UnitCell } from "@/core/crystal/types";
import { LISTED, uniqueLabels } from "@/core/crystal/siteLabels";
import type { MagneticModel, MagneticMoment } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import { composeOperations, operationKey, parseMagneticSymmetryOperation, parseSymmetryOperation } from "@/core/crystal/symmetry";
import { IDENTITY3 } from "@/core/math/mat3";
import { completeSpaceGroup, SpaceGroupSettingError } from "@/core/crystal/spaceGroups";
import { reciprocalMetricTensor } from "@/core/crystal/unitCell";
import { EIGHT_PI_SQUARED } from "@/core/crystal/adp";
import { withMissingBySymmetry } from "@/core/crystal/adpConstraints";
import { snapToSpecialPositions, type SiteSnap } from "@/core/crystal/specialPositions";
import { elementFromLetters, elementsForLabel, formulaElements, labelUsesCase, type LabelContext } from "@/core/crystal/elements";

/** Read the whole value. Keep a note of each fraction or Fortran exponent. */
export function parseCifNumber(raw: string, item = "", readings?: string[], label?: string): number {
  const text = raw.trim();
  const decimal = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?)(?:\s*\([^()]*\))?$/.exec(text);
  const fraction = /^([+-]?\d+)\/(\d+)$/.exec(text);
  let value = NaN;
  if (decimal) {
    value = Number(decimal[1]!.replace(/[dD]/, "e"));
  } else if (fraction) {
    const denominator = Number(fraction[2]);
    if (denominator !== 0 && Number.isFinite(denominator)) value = Number(fraction[1]) / denominator;
  }
  if (!Number.isFinite(value)) {
    const where = label ? `${label} ${item}` : item;
    throw new Error(`${where} "${raw}" is not a CIF number`.trim());
  }
  if (fraction || /[dD]/.test(decimal?.[1] ?? "")) {
    const rounded = Number(value.toPrecision(5));
    readings?.push(`${label ?? item} ${text} as ${Number.isFinite(rounded) ? rounded : value}`);
  }
  return value;
}

/** The standard uncertainty a CIF number carries, in its own units: "0.2398(12)" → 0.0012, "125(12)" → 12; 0 for none. */
export function cifSu(raw: string | undefined): number {
  const m = raw?.trim().match(/^[-+]?(\d*)(?:\.(\d*))?(?:[eEdD]([-+]?\d+))?\((\d+)\)$/);
  if (!m) return 0;
  const decimals = m[2]?.length ?? 0;
  const exponent = m[3] !== undefined ? Number(m[3]) : 0;
  return Number(m[4]) * 10 ** (exponent - decimals);
}

/** Only optional columns have a fallback for missing values, "?" and ".". */
function rowNumber(loop: Loop, row: string[], label: string, readings: string[]) {
  return (column: number, fallback?: number, used = true): number => {
    const raw = row[column]?.trim() ?? "";
    if (fallback !== undefined && (raw === "" || raw === "?" || raw === ".")) return fallback;
    return parseCifNumber(raw, loop.headers[column], used ? readings : undefined, label);
  };
}

/**
 * Element and formal charge from a CIF atom-type symbol: "Fe3+" and "Fe+3" →
 * Fe, +3; "O2-" → O, −2; "Na+" → Na, +1; "FE" → Fe. The charge becomes the
 * site's oxidation state (it selects the magnetic ⟨j0⟩ ion) instead of being
 * dropped. A non-integer charge ("Fe2.5+") is no tabulated oxidation state and
 * is left unset. A symbol whose letters are not an element ("Wat", "OH-") is an
 * error rather than a guess.
 *
 * A leading mass number names an isotope for neutron scattering: "239Pu",
 * "2H", "57Fe3+". It is the way to give Pu, Cm and Am sites the isotope they
 * need (Sears 1992 has no natural-element value for them); an isotope Sears
 * does not tabulate is an error when the neutron amplitude is computed.
 */
export function parseTypeSymbol(type: string): { element: string; isotope?: number; oxidationState?: number } {
  const t = type.trim();
  const m = /^(\d+)?([A-Za-z]{1,2})(?![A-Za-z])(.*)$/.exec(t);
  const element = m ? elementFromLetters(m[2]!) : undefined;
  if (!m || element === undefined || element.length !== m[2]!.length) {
    throw new Error(`CIF: atom type symbol "${type}" is not an element symbol`);
  }
  const species = { element, ...(m[1] !== undefined ? { isotope: Number(m[1]) } : {}) };
  const rest = m[3]!.trim();
  const charge = /^(\d+(?:\.\d+)?)?([+-])$/.exec(rest) ?? /^([+-])(\d+(?:\.\d+)?)?$/.exec(rest);
  if (!charge) return species;
  const signFirst = charge[1] === "+" || charge[1] === "-";
  const sign = (signFirst ? charge[1] : charge[2]) === "-" ? -1 : 1;
  const magnitude = Number((signFirst ? charge[2] : charge[1]) ?? "1");
  return Number.isInteger(magnitude) && magnitude !== 0 ? { ...species, oxidationState: sign * magnitude } : species;
}

/**
 * Element from an atom-site label, used only when the CIF has no type symbol.
 * Letter case decides where the file uses it ("Fe1" → Fe, "Cx1" → C); in a
 * file of capitals the two-letter symbol is read ("FE1" → Fe, "CA1" → Ca,
 * "OW1" → O). See {@link elementsForLabel}.
 */
function elementFromLabel(label: string, context: LabelContext): string {
  const found = elementsForLabel(label, context);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) throw new Error(`CIF: no _atom_site_type_symbol and label "${label}" names no element`);
  throw new Error(
    `CIF: no _atom_site_type_symbol, and label "${label}" could be ${found.join(" or ")}: other labels use ` +
      `lower case, so its second capital need not be part of a symbol. Add _atom_site_type_symbol.`,
  );
}

/** One CIF token. `quoted` marks a quoted string or a semicolon text field:
 *  always a value, never a tag, a reserved word or the null `?`/`.`. */
interface CifToken {
  readonly text: string;
  readonly quoted: boolean;
  /** Untrimmed semicolon field for fixed-column HKL data. */
  readonly field?: string;
  /** 1-based line the token starts on. */
  readonly line: number;
}

/** Split one line (no text field) into tokens. A comment starts with `#` at a
 *  token boundary. A quoted string ends at its quote followed by whitespace or
 *  the end of the line, so 'O'Brien' is one value; an unterminated quote is
 *  read as a bare word. */
function tokenizeLine(line: string, lineNo: number, out: CifToken[]): void {
  let i = 0;
  while (i < line.length) {
    const c = line[i]!;
    if (/\s/.test(c)) {
      i++; // any whitespace, including a byte-order mark
      continue;
    }
    if (c === "#") return;
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < line.length && !(line[j] === c && (j + 1 === line.length || /\s/.test(line[j + 1]!)))) j++;
      if (j < line.length) {
        out.push({ text: line.slice(i + 1, j), quoted: true, line: lineNo });
        i = j + 1;
        continue;
      }
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j]!)) j++;
    out.push({ text: line.slice(i, j), quoted: false, line: lineNo });
    i = j;
  }
}

/**
 * CIF 1.1 tokens. A line starting with `;` opens a text field that runs to the
 * next line starting with `;`; its lines are one value, so a `_tag`, `loop_` or
 * `data_` inside it is text, not syntax.
 */
function tokenizeCif(text: string): CifToken[] {
  const lines = text.split(/\r\n|\r|\n/);
  const tokens: CifToken[] = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    if (!line.startsWith(";")) {
      tokenizeLine(line, n + 1, tokens);
      continue;
    }
    const body = [line.slice(1)];
    let end = n + 1;
    while (end < lines.length && !lines[end]!.startsWith(";")) body.push(lines[end++]!);
    if (end === lines.length) throw new Error(`CIF line ${n + 1}: the text field opened by ";" is never closed`);
    const field = body.join("\n");
    tokens.push({ text: field.trim(), field, quoted: true, line: n + 1 });
    tokenizeLine(lines[end]!.slice(1), end + 1, tokens);
    n = end;
  }
  return tokens;
}

/** The reserved word a token is (`data_<name>` → "data_"), if any. */
function reservedWord(t: CifToken): string | undefined {
  if (t.quoted) return undefined;
  const lower = t.text.toLowerCase();
  if (lower.startsWith("data_")) return "data_";
  if (lower.startsWith("save_")) return "save_";
  return lower === "loop_" || lower === "global_" || lower === "stop_" ? lower : undefined;
}

const isTag = (t: CifToken): boolean => !t.quoted && t.text.startsWith("_");

interface Loop {
  readonly headers: string[];
  readonly rows: string[][];
  /** Set when the values do not fill whole rows; reading the loop throws it. */
  readonly malformed?: string;
}

/**
 * Rows of a loop. CIF puts rows anywhere — wrapped over lines, several to a
 * line — so the values are cut into rows of `headers.length`. One exception
 * keeps a non-conformant layout readable as before: when every line holds the
 * same number of values, more than one row's worth but not a whole number of
 * rows (MAGNDATA's `1 x,y,z,+1 mx,my,mz` under two tags), each line is a row
 * and the extra values are ignored. Values that cannot be cut into rows mark
 * the loop malformed instead of shifting every later column.
 */
function loopRows(headers: string[], values: CifToken[]): Pick<Loop, "rows" | "malformed"> {
  const n = headers.length;
  if (values.length === 0) return { rows: [] };
  const perLine = byLine(values);
  const width = perLine[0]!.length;
  const uniform = perLine.every((r) => r.length === width);
  if (n > 0 && uniform && (width === n || (width > n && width % n !== 0))) return { rows: perLine };
  // Every line short by the same count, and not a clean wrap of a row over
  // several lines: a column is missing, so cutting rows would misalign them.
  const missingColumn = uniform && width < n && n % width !== 0;
  return missingColumn ? { rows: [], malformed: unfilled(headers, values) } : streamRows(headers, values);
}

/** The values of each line that has any. */
function byLine(values: readonly CifToken[]): string[][] {
  const perLine: string[][] = [];
  let last = -1;
  for (const v of values) {
    if (v.line !== last) perLine.push([]);
    perLine[perLine.length - 1]!.push(v.text);
    last = v.line;
  }
  return perLine;
}

const unfilled = (headers: readonly string[], values: readonly CifToken[]): string =>
  `CIF loop ${headers[0] ?? "(no tags)"} (line ${values[0]!.line}): ${values.length} values ` +
  `in lines of ${[...new Set(byLine(values).map((r) => r.length))].join("/")} do not fill rows of ${headers.length} columns`;

/** Rows of a loop as CIF has them: one stream of values, cut by the number of tags. A line break says nothing. Malformed only when the count does not divide. */
function streamRows(headers: readonly string[], values: readonly CifToken[]): Pick<Loop, "rows" | "malformed"> {
  const n = headers.length;
  if (values.length === 0) return { rows: [] };
  if (n === 0 || values.length % n !== 0) return { rows: [], malformed: unfilled(headers, values) };
  const rows: string[][] = [];
  for (let i = 0; i < values.length; i += n) rows.push(values.slice(i, i + n).map((v) => v.text));
  return { rows };
}

interface ParsedCif<T = Loop> {
  readonly items: Map<string, string>;
  readonly loops: T[];
  readonly repeated?: [string, string][];
}

/** Where a block's `data_` name is kept among its items (no CIF tag starts with a space). */
const BLOCK_NAME = " data_block";

/**
 * A phase's name: _pd_phase_name, else the common or mineral name, else the
 * formula ("Mn3 Ga" → "Mn3Ga"), else the data block's own name when it is not
 * a placeholder ("global", a number), else "structure".
 */
function phaseName(items: ReadonlyMap<string, string>): string {
  const value = (key: string): string | undefined => {
    const t = items.get(key)?.trim().replace(/^(['"])(.*?)\1?$/s, "$2").trim();
    return t === undefined || t === "" || t === "?" || t === "." ? undefined : t;
  };
  const formula = value("_chemical_formula_sum")?.replace(/\s+/g, "");
  const block = items.get(BLOCK_NAME)?.trim();
  const usableBlock = block && !/^(global|data|structure|phase|\d+|[a-z])$/i.test(block) ? block.replace(/_/g, " ") : undefined;
  return value("_pd_phase_name") ?? value("_chemical_name_common") ?? value("_chemical_name_mineral") ?? formula ?? usableBlock ?? "structure";
}

/** One loop as its values stand: tags in lower case, rows, and the line each starts on. */
export interface CifLoop {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly lines: readonly number[];
  /** Set when the values do not fill whole rows (`rows` is then empty). */
  readonly malformed?: string;
}

/** Every loop of a CIF, in every data block, as one stream of values wherever its lines end (`streamRows`, without the exception `loopRows` makes): for a reflection loop (parsers/shelxHkl.ts). */
export function cifLoops(text: string): CifLoop[] {
  return cifReflectionBlocks(text).flatMap((block) => block.loops);
}

/** Keep radiation items with their reflection loop. Unlike structure loops these always use strict stream rows. */
export function cifReflectionBlocks(text: string): ParsedCif<CifLoop>[] {
  return readBlocks(text, (tags, values) => {
    const headers = tags.map((h) => h.toLowerCase());
    const cut = streamRows(headers, values);
    return { headers, lines: cut.rows.map((_, r) => values[r * headers.length]!.line), ...cut };
  }, true);
}

/**
 * Split a (possibly multi-block) CIF into its `data_` blocks, parsing each into
 * its own items + loops. A single-block file yields one block. Keeping blocks
 * separate avoids cross-contamination — e.g. a file with X-ray, neutron, and
 * refined-XRD blocks must not take its cell from one block and its atoms from
 * another.
 */
function readBlocks<T>(text: string, readLoop: (headers: string[], values: CifToken[]) => T, reflections = false): ParsedCif<T>[] {
  const blocks: ParsedCif<T>[] = [];
  let items = new Map<string, string>();
  let loops: T[] = [];
  let repeated: [string, string][] = [];
  const flush = (): void => {
    if (items.size > (items.has(BLOCK_NAME) ? 1 : 0) || loops.length > 0) blocks.push({ items, loops, repeated });
  };

  const tokens = tokenizeCif(text);
  const isValue = (t: CifToken | undefined): t is CifToken => t !== undefined && !isTag(t) && reservedWord(t) === undefined;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    const word = reservedWord(t);
    if (word === "data_") {
      // New data block — start fresh so blocks never merge. Its name is kept
      // (under a key no CIF tag can have) as the last fallback for the phase name.
      flush();
      items = new Map<string, string>([[BLOCK_NAME, t.text.slice(5)]]);
      loops = [];
      repeated = [];
      i++;
      continue;
    }
    if (word === "loop_") {
      i++;
      const headers: string[] = [];
      while (i < tokens.length && isTag(tokens[i]!)) headers.push(tokens[i++]!.text);
      const values: CifToken[] = [];
      while (isValue(tokens[i])) values.push(tokens[i++]!);
      loops.push(readLoop(headers, values));
      continue;
    }
    if (isTag(t)) {
      const key = t.text.toLowerCase();
      const value = tokens[i + 1];
      i++;
      if (isValue(value)) {
        // Further bare words on the value's line belong to it: a common
        // non-conformant spelling is `_symmetry_space_group_name_H-M P 21/c`.
        let text = value.text;
        i++;
        while (!value.quoted && isValue(tokens[i]) && !tokens[i]!.quoted && tokens[i]!.line === value.line) {
          text += ` ${tokens[i++]!.text}`;
        }
        if (reflections && key === "_shelx_hkl_file") {
          if (value.field && text && text !== "?" && text !== ".") items.set(key, value.field);
          continue;
        }
        if (reflections && items.has(key)) repeated.push([key, items.get(key)!]);
        items.set(key, text);
      }
      continue;
    }
    i++; // global_, save_, stop_, or a stray value
  }
  flush();
  return blocks;
}

function parseCifBlocks(text: string): ParsedCif {
  const blocks = readBlocks(text, (headers, values) => ({ headers, ...loopRows(headers, values) }));
  if (blocks.length === 0) return { items: new Map(), loops: [] };
  // Prefer the first block that actually carries atom sites, so a leading
  // metadata-only (global) block or a non-structural block is skipped.
  const hasAtoms = (b: ParsedCif): boolean =>
    b.loops.some((l) => l.headers.some((h) => h.toLowerCase().includes("atom_site_fract")));
  return blocks.find(hasAtoms) ?? blocks[0]!;
}

/** The first loop whose tags satisfy `predicate`; throws if that loop's values
 *  do not fill whole rows, rather than reading misaligned columns. */
function findLoop(loops: Loop[], predicate: (headers: string[]) => boolean): Loop | undefined {
  const loop = loops.find((l) => predicate(l.headers.map((h) => h.toLowerCase())));
  if (loop?.malformed) throw new Error(loop.malformed);
  return loop;
}

const CELL_TAGS = { a: "_cell_length_a", b: "_cell_length_b", c: "_cell_length_c", alpha: "_cell_angle_alpha", beta: "_cell_angle_beta", gamma: "_cell_angle_gamma" } as const;

function parseCell(items: Map<string, string>, readings: string[]): UnitCell {
  return Object.fromEntries(Object.entries(CELL_TAGS).map(([field, key]) => {
    const v = items.get(key);
    if (v === undefined) throw new Error(`CIF missing ${key}`);
    return [field, parseCifNumber(v, key, readings)];
  })) as Record<keyof typeof CELL_TAGS, number>;
}

/** The cell's su as the CIF gives them (12.7506(1)), or undefined when it gives none. */
function parseCellSu(items: Map<string, string>): StructureModel["cellSu"] {
  const su = Object.fromEntries(Object.entries(CELL_TAGS).map(([k, tag]) => [k, cifSu(items.get(tag))]).filter(([, v]) => (v as number) > 0));
  return Object.keys(su).length > 0 ? su : undefined;
}

/** Options for reading a CIF. */
export interface CifParseOptions {
  /**
   * The setting to use when the CIF gives no symmetry operations and its
   * symbol/number fits more than one setting — the extended symbol of one of
   * the candidates a {@link SpaceGroupSettingError} lists (e.g. "F d -3 m:2").
   * A CIF with no symmetry at all is read only with "P 1": its atom list is
   * then the whole cell, as in the fully expanded files diffpy writes.
   */
  readonly spaceGroupSetting?: string;
}

/**
 * What to check when the symmetry list writes shifts as rounded decimals:
 * operations are compared on a grid of twelfths, so a list with 0.333 can be
 * read with too many or too few of them. Decimals that are whole
 * twenty-fourths (0.5, 0.25, 0.125) are exact. `lists`: the loops the
 * operations were read from, not another list the file also has.
 */
function shiftNoteOf(lists: readonly (Loop | undefined)[], count: number): string | null {
  for (const loop of lists) {
    const column = loop?.headers.findIndex((h) => h.toLowerCase().includes("xyz")) ?? -1;
    for (const row of loop?.rows ?? []) {
      const rounded = row[column]?.match(/\d*\.\d+/g)?.find((v) => Math.abs(Number(v) * 24 - Math.round(Number(v) * 24)) > 1e-9);
      if (rounded) return `The symmetry list writes shifts as decimals (${rounded}), and MATERIA can then count wrong. It reads ${count} operation${count === 1 ? "" : "s"}. Check that number, or write fractions such as 1/3.`;
    }
  }
  return null;
}

/** The loop the operations of a structure CIF are read from. */
const symmetryLoop = (loops: Loop[]): Loop | undefined => findLoop(loops, (h) =>
  h.some((k) => k.includes("space_group_symop_operation_xyz") || k.includes("symmetry_equiv_pos_as_xyz")));
/** The loops a magnetic CIF's operations and centrings are read from. */
const magneticLoop = (loops: Loop[], list: "operation" | "centering"): Loop | undefined => findLoop(loops, (h) =>
  h.some((k) => magTag(k).includes(`space_group_symop_magn_${list}_xyz`)));

const joinNotes = (...notes: readonly (string | null)[]): string | null => notes.filter((n) => n !== null).join(" ") || null;

function parseSpaceGroup(items: Map<string, string>, loops: Loop[], cell?: UnitCell, setting?: string): SpaceGroup {
  const symLoop = symmetryLoop(loops);
  const xyz = symLoop?.headers.findIndex(h => h.toLowerCase().includes("xyz")) ?? -1;
  const explicitOps = symLoop?.rows.map(row => parseSymmetryOperation(row[xyz >= 0 ? xyz : row.length - 1]!)) ?? [];

  const hm = cifText(items.get("_symmetry_space_group_name_h-m") ?? items.get("_space_group_name_h-m_alt"));
  const hall = cifText(items.get("_symmetry_space_group_name_hall") ?? items.get("_space_group_name_hall"));
  const numText = cifText(items.get("_symmetry_int_tables_number") ?? items.get("_space_group_it_number"));
  const number = numText !== undefined ? parseInt(numText, 10) : undefined;

  // Explicit operations (closed, with the centring the lattice letter implies)
  // are authoritative. Without them the setting is built from the table of all
  // 564 settings, which throws for an unknown, contradictory or ambiguous
  // description — e.g. "F d -3 m" alone, which may be origin choice 1 or 2.
  // There is no P1 fallback: expanding an asymmetric unit in P1 is silently
  // wrong.
  try {
    return completeSpaceGroup(
      {
        operations: explicitOps,
        ...(hm !== undefined ? { hermannMauguin: hm } : {}),
        ...(number !== undefined && !Number.isNaN(number) ? { number } : {}),
      },
      cell,
      { ...(hall !== undefined ? { hall } : {}), ...(setting !== undefined ? { setting } : {}) },
    );
  } catch (e) {
    if (e instanceof SpaceGroupSettingError) {
      throw new SpaceGroupSettingError(`CIF space group: ${e.message}`, e.candidates);
    }
    throw e;
  }
}

/** A CIF text value with surrounding quotes removed; undefined for absent, empty, `?` (unknown) and `.` (inapplicable). */
function cifText(raw: string | undefined): string | undefined {
  const t = raw?.trim().replace(/^['"]|['"]$/g, "").trim();
  return t === undefined || t === "" || t === "?" || t === "." ? undefined : t;
}

type Tensor = [number, number, number, number, number, number];
const tensorUnits = ["U", "B", "beta"] as const;
const tensorTags = (unit: string) => ["11", "22", "33", "12", "13", "23"].map(ij => `_atom_site_aniso_${unit}_${ij}`);
const anisoTag = (h: string) => h.toLowerCase().replace("_aniso.", "_aniso_");
const tensorColumns = new Set(tensorUnits.flatMap(tensorTags).map(anisoTag));
interface AnisoAdp {
  readonly uAniso: Tensor;
  readonly su: Tensor | undefined;
  readonly missing: { item: string; component: number }[];
  /** U = the file's value / divisor. */
  readonly divisors: readonly number[];
  readonly readingSuffixes: string[];
}

/** beta_ij = 2π² a*_i a*_j U_ij. The reciprocal lengths are in Å⁻¹, also for oblique cells. */
function betaDivisors(cell: UnitCell): Tensor {
  const g = reciprocalMetricTensor(cell);
  const a = Math.sqrt(g[0][0]), b = Math.sqrt(g[1][1]), c = Math.sqrt(g[2][2]);
  return [a * a, b * b, c * c, a * b, a * c, b * c].map((v) => 2 * Math.PI ** 2 * v) as Tensor;
}

/** Keep each tensor and its uncertainties together, both in U units. Decide about missing cells only on selection. */
function parseAnisotropicAdps(loops: Loop[], unit: "U" | "B" | "beta", cell: UnitCell, shared: Map<string[], string[]>) {
  const tags = tensorTags(unit.toLowerCase());
  const [loop, second] = loops.filter((l) => l.headers.some((tag) => tags.includes(anisoTag(tag))));
  if (second) throw new Error(`_atom_site_aniso_${unit} columns occur in multiple loops`);
  if (loop?.malformed) throw new Error(loop.malformed);
  const adps = new Map<string, AnisoAdp>();
  if (!loop) return adps;
  const headers = loop.headers.map(anisoTag);
  const iLabel = headers.indexOf("_atom_site_aniso_label");
  if (iLabel < 0) return adps;
  const columns = tags.map((tag) => headers.indexOf(tag));
  const divisors = unit === "beta" ? betaDivisors(cell) : columns.map(() => unit === "B" ? EIGHT_PI_SQUARED : 1);
  for (const row of loop.rows) {
    const label = row[iLabel]!;
    const readings: string[] = [];
    const read = rowNumber(loop, row, label, readings);
    const values = columns.map((i, j) => read(i, NaN) / divisors[j]!);
    if (values.every(Number.isNaN)) continue;
    const missing = values.flatMap((v, j) => Number.isNaN(v)
      ? [{ item: loop.headers[columns[j]!] ?? tensorTags(unit)[j]!, component: j }]
      : []);
    const su = columns.map((i, j) => cifSu(row[i]) / divisors[j]!) as Tensor;
    const adp: AnisoAdp = {
      missing, divisors,
      readingSuffixes: readings.map(r => r.slice(label.length)),
      uAniso: values.map((v) => Number.isNaN(v) ? 0 : v) as Tensor,
      su: su.some((x) => x > 0) ? su : undefined,
    };
    for (const site of shared.get(row) ?? [label]) adps.set(site, adp);
  }
  return adps;
}

/** A site's disorder alternative from its group and assembly ("." or "?" for none): none for an ordered site, or group 0 (SHELXL's PART 0). */
function disorderOf(group: string | undefined, assembly: string | undefined): { disorder?: { assembly: string; group: number } } {
  const g = group === undefined ? NaN : parseInt(group, 10);
  return Number.isFinite(g) && g !== 0 ? { disorder: { assembly: assembly ?? "", group: g } } : {};
}

/** MATERIA's own loop, by site label: what the site is, in parseTypeSymbol's form ("7Li1+"; core/export/species.ts), and the type symbol written beside it. */
interface OwnSpecies { readonly species: string; readonly symbol: string | undefined }
type TypedSpecies = ReturnType<typeof parseTypeSymbol>;
const readSpecies = (text: string): TypedSpecies | undefined => {
  try { return parseTypeSymbol(text); } catch { return undefined; }
};
/** Element and isotope: "7Li", "Li"; "2H" for D. */
const nuclide = (s: TypedSpecies): string => (s.element === "D" ? "2H" : `${s.isotope ?? ""}${s.element}`);

/**
 * The species a type symbol and MATERIA's own loop give together. The type
 * symbol always decides the element and the charge; the loop adds the isotope,
 * where it names the same element. The loop's charge is believed in one place:
 * beside a bare symbol (no charge written, not even 0) in a file that says its symbols are neutral
 * (`neutral`: a CIF of X-ray data, a mode CIF; export/species.ts), which holds
 * the charge nowhere else. `ignored`: the loop says something else than was read.
 */
function withSpecies(symbol: string, own: OwnSpecies | undefined, neutral: boolean): { readonly species: TypedSpecies; readonly ignored: boolean } {
  const typed = parseTypeSymbol(symbol);
  if (own === undefined) return { species: typed, ignored: false };
  const s = readSpecies(own.species);
  if (s === undefined) return { species: typed, ignored: true };
  // A symbol that names its nuclide itself (D, "6Li"); else the element, not one changed since from another (D made H is hydrogen).
  const named = typed.element === "D" || typed.isotope !== undefined;
  const same = named
    ? nuclide(s) === nuclide(typed)
    : (s.element === "D" ? "H" : s.element) === typed.element && (own.symbol === undefined || readSpecies(own.symbol)?.element === typed.element);
  const { element, isotope } = same ? s : typed;
  // Bare: the element's letters alone. A written charge decides, and "Fe0+" is one, though it reads as none.
  const bare = /^\d*[A-Za-z]+$/.test(symbol.trim());
  const charge = neutral && same && bare ? s.oxidationState : typed.oxidationState;
  return {
    species: { element, ...(isotope !== undefined ? { isotope } : {}), ...(charge !== undefined ? { oxidationState: charge } : {}) },
    ignored: !same || (s.oxidationState !== undefined && s.oxidationState !== charge),
  };
}

function notedList(readings: string[], between = ", "): string {
  const more = readings.length > LISTED ? ` and ${readings.length - LISTED} more` : "";
  return readings.slice(0, LISTED).join(between) + more;
}

function numberNoteOf(readings: string[], adpNote: string): string | null {
  return readings.length ? `Read ${notedList(readings)}. ${adpNote}`.trim() : adpNote || null;
}

/** The line for the sites whose own loop was not followed, or null. */
function symbolNoteOf(sites: readonly { readonly label: string; readonly own: string; readonly symbol: string }[]): string | null {
  if (sites.length === 0) return null;
  const list = (key: "own" | "symbol") => sites.slice(0, LISTED).map(s => s[key]).join(", ");
  return `${notedList(sites.map(s => s.label))}: MATERIA's own item says ${list("own")}, the type symbol ${list("symbol")}; read by the type symbol.`;
}

function parseSites(items: Map<string, string>, loops: Loop[], cell: UnitCell, readings: string[]) {
  const atomLoop = findLoop(loops, (h) => h.some((k) => k.includes("atom_site_fract_x")));
  if (!atomLoop) return { sites: [], labelNote: null, symbolNote: null, converted: [], partial: [] };
  const converted: string[] = [];
  const partial: PartialAdp[] = [];

  const headers = atomLoop.headers.map(h => h.toLowerCase());
  const col = (name: string): number => headers.indexOf(name);
  const iLabel = col("_atom_site_label");
  const iType = col("_atom_site_type_symbol");
  const iX = col("_atom_site_fract_x");
  const iY = col("_atom_site_fract_y");
  const iZ = col("_atom_site_fract_z");
  const iOcc = col("_atom_site_occupancy");
  // Accept the older Uani/Uiso tag too so anisotropic sites keep their U tensor.
  const iAdpType = col("_atom_site_adp_type") >= 0 ? col("_atom_site_adp_type") : col("_atom_site_thermal_displace_type");
  // U_iso and B_iso are the same quantity in different units (B = 8π²U). Which
  // one a file carries is a dialect choice — GSAS-II/VESTA write U, the
  // structure-report dialects often write B — so read either. A file with no
  // column at all leaves B_iso = 0, which is a *missing* ADP, not a cold one:
  // callers warn (see zeroAdpWarning); substituting a default here would
  // invent physics.
  const iU = col("_atom_site_u_iso_or_equiv");
  const iB = col("_atom_site_b_iso_or_equiv");
  const iMult = col("_atom_site_site_symmetry_multiplicity");
  // SHELXL's PART: the assembly a disordered site belongs to, and its alternative (group) in it.
  const iAssembly = col("_atom_site_disorder_assembly");
  const iGroup = col("_atom_site_disorder_group");
  // For labels without a type symbol: does the file write element symbols in
  // proper case anywhere, and which elements does its formula name?
  const formula = cifText(items.get("_chemical_formula_sum"));
  const labelContext: LabelContext = {
    caseAware: iLabel >= 0 && atomLoop.rows.some((r) => labelUsesCase(r[iLabel] ?? "")),
    ...(formula !== undefined ? { formula: formulaElements(formula) } : {}),
  };

  const symbols = atomLoop.rows.map(row => cifText(row[iType]));
  const names = atomLoop.rows.map((r, i) => r[iLabel] ?? readSpecies(symbols[i] ?? "")?.element ?? "");
  // Mode axes refer to the original labels. Match parseModeCif's first ID loop for each kind.
  const hasModes = ["displacive", "occupancy", "magnetic", "rotational", "strain"].some(kind =>
    loops.find(l => l.headers.some(h => h.toLowerCase() === `_iso_${kind}mode_id`))?.rows.length);
  const linked: { rows: string[][]; column: number; tensor: boolean }[] = [];
  const changes = hasModes ? undefined : uniqueLabels(names, taken => {
    for (const { headers, rows } of loops) {
      for (const [column, key] of headers.map(magTag).entries()) {
        // Reserve even unused rows. The atom rows themselves already have their names reserved.
        if (rows === atomLoop.rows && (column === iLabel || !key.includes("label"))) continue;
        for (const row of rows) taken.add(row[column]!);
        if (key === "_iso_coordinate_label") for (const row of rows) taken.add(row[column]!.replace(/_[xyz]$/, ""));
        const tensor = key === "_atom_site_aniso_label" && headers.some(h => tensorColumns.has(anisoTag(h)));
        if (tensor || key === "_materia_site_label" || key.includes("atom_site_moment_label")) linked.push({ rows, column, tensor });
      }
    }
  });
  const adpTypes = atomLoop.rows.map(row => cifText(row[iAdpType])?.toLowerCase());
  const eligible = (i: number) => [undefined, "uani", "bani", "beta", "betaani"].includes(adpTypes[i]);
  const hasUnknown = (name: string) => names.some((n, i) => n === name && adpTypes[i] === undefined);
  const ambiguous = new Set<string>();
  let tensorProblem = "Too few";
  const ownLoop = findLoop(loops, h => h.includes("_materia_site_species"));
  const tags = ownLoop?.headers.map(h => h.toLowerCase()) ?? [];
  const ownLabel = tags.indexOf("_materia_site_label");
  const speciesByRow = new Map<string[], OwnSpecies>();
  for (const row of ownLoop?.rows ?? []) {
    const species = cifText(row[tags.indexOf("_materia_site_species")]);
    if (species && ownLabel >= 0) speciesByRow.set(row, { species, symbol: cifText(row[tags.indexOf("_materia_site_type_symbol")]) });
  }
  const neutralSymbols = cifText(items.get("_materia_species_symbols_neutral"))?.toLowerCase() === "yes";
  const readSite = (i: number, own?: OwnSpecies) => symbols[i] ? withSpecies(symbols[i], own, neutralSymbols) : undefined;
  // Pair before discarding empty tensors or zero moments. Full rows take precedence.
  const shared = new Map<string[], string[]>();
  for (const { rows, column, tensor } of linked) {
    for (const [name, group] of changes!.repeated) {
      const matches = rows.filter(r => r[column] === name);
      const partialTable = matches.length > 0 && matches.length < group.length;
      let targets = tensor && partialTable
        ? changes!.labels.filter((_, i) => names[i] === name && eligible(i)) : group;
      if (rows === ownLoop?.rows && column === ownLabel && partialTable) {
        const indices = names.flatMap((n, i) => n === name ? [i] : []);
        targets = matches.flatMap(row => {
          const own = speciesByRow.get(row);
          const exact = indices.filter(i => own?.symbol && symbols[i] === own.symbol);
          const candidates = (exact.length ? exact : indices).filter(i =>
            own && readSite(i, own)?.ignored === false);
          return candidates.length === 1 ? [changes!.labels[candidates[0]!]!] : [];
        });
        if (new Set(targets).size !== matches.length) continue;
      }
      if (tensor && partialTable && targets.length > 0 && matches.length !== targets.length) {
        if (targets.length < matches.length) tensorProblem = "Ambiguous";
        if (matches.length === 1 && !hasUnknown(name)) shared.set(matches[0]!, targets);
        else ambiguous.add(name);
      }
      if (matches.length !== targets.length) continue;
      for (const [i, row] of matches.entries()) row[column] = targets[i]!;
    }
  }
  if (ambiguous.size) {
    const sites = [...ambiguous].some(hasUnknown) ? "sites with anisotropic or unknown ADP types" : "explicitly anisotropic sites";
    throw new Error(`${tensorProblem} tensor rows for the ${sites} named ${[...ambiguous].join(", ")}. Give each atom site a unique label and use the same label on its corresponding tensor row.`);
  }
  const tensors = tensorUnits.map(unit => parseAnisotropicAdps(loops, unit, cell, shared));
  const species = new Map([...speciesByRow].map(([row, own]) => [row[ownLabel]!, own]));
  const notFollowed: { label: string; own: string; symbol: string }[] = [];
  const sites = nameUnnamedDisorders(atomLoop.rows.map((row, index): AtomSite => {
    const label = changes?.labels[index] ?? names[index]!;
    const own = iLabel >= 0 ? species.get(label) : undefined;
    const read = readSite(index, own);
    if (read?.ignored) notFollowed.push({ label, own: own!.species, symbol: symbols[index]! });
    const typed: TypedSpecies = read?.species ?? { element: elementFromLabel(row[iLabel] ?? "", labelContext) };
    const number = rowNumber(atomLoop, row, label, readings);
    const position: Vec3 = [number(iX), number(iY), number(iZ)];
    const rows = eligible(index) ? tensors.map(byLabel => byLabel.get(label)) : [];
    const [u, , beta] = rows;
    // Complete rows win over partial ones. A row of zeros is no tensor, but Uani keeps its U row.
    const nonzero = rows.filter((r) => r?.uAniso.some((v) => v !== 0));
    const aniso = nonzero.find(r => r!.missing.length === 0) ?? nonzero[0]
      ?? (adpTypes[index] === "uani" ? u : undefined);
    if (aniso) {
      const diagonal = aniso.missing.find((m) => m.component < 3);
      if (diagonal) throw new Error(`${label} ${diagonal.item} is missing`);
      if (aniso.missing.length) partial.push({ index, adp: aniso });
      if (aniso === beta) converted.push(label);
      for (const suffix of aniso.readingSuffixes) readings.push(label + suffix);
    }
    // Check both columns, but only report the values used.
    const uIso = number(iU, NaN, !aniso);
    const bIsoRead = number(iB, 0, !aniso && Number.isNaN(uIso));
    const bIso = Number.isNaN(uIso) ? bIsoRead : EIGHT_PI_SQUARED * uIso;
    const adp = aniso ? { kind: "anisotropic" as const, uAniso: aniso.uAniso } : { kind: "isotropic" as const, bIso };
    // The published su's, kept beside the values for comparing a re-refinement's esds (U from B: su/8π²).
    const suPosition: [number, number, number] = [cifSu(row[iX]), cifSu(row[iY]), cifSu(row[iZ])];
    const suOcc = iOcc >= 0 ? cifSu(row[iOcc]) : 0;
    const suU = iU >= 0 && cifSu(row[iU]) > 0 ? cifSu(row[iU]) : iB >= 0 ? cifSu(row[iB]) / EIGHT_PI_SQUARED : 0;
    const suAniso = aniso?.su;
    const hasSu = suPosition.some((x) => x > 0) || suOcc > 0 || suU > 0 || suAniso !== undefined;
    return {
      label,
      ...typed,
      position,
      occupancy: number(iOcc, 1),
      adp,
      ...(iMult >= 0 && row[iMult] !== undefined ? { multiplicity: parseInt(row[iMult]!, 10) } : {}),
      ...disorderOf(iGroup >= 0 ? cifText(row[iGroup]) : undefined, iAssembly >= 0 ? cifText(row[iAssembly]) : undefined),
      ...(hasSu ? { su: { position: suPosition, occupancy: suOcc, uIso: suU, ...(suAniso ? { uAniso: suAniso } : {}) } } : {}),
    };
  }));
  return { sites, labelNote: changes?.labelNote, symbolNote: symbolNoteOf(notFollowed), converted, partial };
}

/** A site, by its place in the list, whose tensor lacks cross terms. */
interface PartialAdp { readonly index: number; readonly adp: AnisoAdp }

/**
 * The sites on their special positions, their missing cross terms as the site
 * symmetry asks where it fixes them, else 0, and the line that says so.
 */
function placedSites(structure: StructureModel, converted: string[], partial: readonly PartialAdp[]) {
  const placed = snapToSpecialPositions(structure);
  const zero: string[] = [];
  const bySymmetry: string[] = [];
  const sites = [...placed.structure.sites];
  for (const { index, adp } of partial) {
    const site = sites[index]!;
    const uAniso = withMissingBySymmetry(structure.spaceGroup.operations, site.position, adp.uAniso, adp.missing.map((m) => m.component), structure.cell);
    const terms = adp.missing.map(({ item, component }) => ({ name: item.replace(/^_atom_site_aniso[._]/i, ""), value: uAniso[component]! * adp.divisors[component]! }));
    const zeros = terms.filter((t) => t.value === 0).map((t) => t.name);
    const fixed = terms.filter((t) => t.value !== 0);
    if (zeros.length) zero.push(`${site.label} ${zeros.join(", ")} as 0`);
    if (!fixed.length) continue;
    bySymmetry.push(`${site.label} ${fixed.map((t) => t.name).join(", ")} ${fixed.length > 1 ? "are" : "is"} missing: read as ${fixed.map((t) => Number(t.value.toPrecision(4))).join(", ")}`);
    sites[index] = { ...site, adp: { kind: "anisotropic", uAniso } };
  }
  const adpNote = [
    converted.length ? `Converted beta to U for ${notedList(converted)}.` : "",
    zero.length ? `Read ${notedList(zero)}.` : "",
    bySymmetry.length ? `${notedList(bySymmetry, "; ")}, as the site's symmetry asks.` : "",
  ].filter(Boolean).join(" ");
  return { structure: bySymmetry.length ? { ...placed.structure, sites } : placed.structure, snapped: placed.snapped, adpNote };
}

/**
 * A CIF that groups its disordered sites (_atom_site_disorder_group) without
 * naming their assemblies: each run of disordered rows between ordered ones
 * is one assembly, lettered in order, as SHELXL writes the atoms of one PART
 * block together. Two disorders are then never read as one.
 */
function nameUnnamedDisorders(sites: AtomSite[]): AtomSite[] {
  if (!sites.some((s) => s.disorder && s.disorder.assembly === "")) return sites;
  let run = -1;
  return sites.map((site, i) => {
    if (!site.disorder) return site;
    if (!sites[i - 1]?.disorder) run++;
    return site.disorder.assembly === "" ? { ...site, disorder: { ...site.disorder, assembly: String.fromCharCode(65 + (run % 26)) } } : site;
  });
}

/**
 * Parse a CIF string into a StructureModel. Throws a SpaceGroupSettingError
 * when the CIF gives no symmetry operations and its symbol/number is unknown or
 * fits several settings; `options.spaceGroupSetting` picks one of the latter.
 */
export function parseCif(text: string, id = "structure", options: CifParseOptions = {}): StructureModel {
  return parseCifWithSnaps(text, id, options).structure;
}

/**
 * parseCif, with the sites it moved onto their special positions: a site the
 * engine reads as special (within 1e-3) is placed on it exactly, so a file's
 * rounded 0.3333 is 1/3 for every path that reads it (specialPositions.ts).
 * `numberNote`: fractions and Fortran exponents read, beta conversions and missing cross terms, and a symmetry list
 * with rounded decimal shifts, in that order, or null.
 * `symbolNote`: the sites where MATERIA's own loop and the type symbol disagree, for the user; null for none.
 */
export function parseCifWithSnaps(text: string, id = "structure", options: CifParseOptions = {}): Omit<MagneticCifResult, "magnetic"> {
  const { magnetic: _magnetic, ...result } = readCif(text, id, options, false);
  return result;
}

/**
 * Parse magnetic (BNS) symmetry operations from an mCIF, if present.
 *
 * magCIF splits a magnetic space group across TWO loops, and the group is their
 * product: `_space_group_symop_magn_operation.xyz` holds the coset
 * representatives, `_space_group_symop_magn_centering.xyz` the centering
 * translations — including ANTI-translations (θ = −1), which is how a black-and-
 * white lattice is written. Reading only the operation loop silently yields a
 * fraction of the group: MnO (MAGNDATA 1.31, BNS C_c2/c) lists 4 operations and
 * 32 centerings, so its 32-Mn magnetic cell came out with 4 Mn — one eighth of
 * the structure, with no error anywhere.
 */
const IDENTITY_OPERATION: SymmetryOperation = {
  rotation: IDENTITY3, translation: [0, 0, 0], xyz: "x,y,z", timeReversal: 1,
};

/**
 * A magCIF tag with its dots read as underscores. One item has several
 * spellings: the DDLm `_space_group_symop_magn_operation.xyz` and
 * `_atom_site_moment.label`, and the older ones Jana2006 and early exports
 * write, `_space_group_symop.magn_operation_xyz` and `_atom_site_moment_label`.
 * Matching only the DDLm form read such a file with no magnetic model, its
 * atoms expanded by the H-M symbol alone: no anti-centring, often another
 * origin, half the atoms of a site missing — and no error.
 */
const magTag = (tag: string): string => tag.toLowerCase().replace(/\./g, "_");

function parseMagneticSpaceGroup(items: Map<string, string>, loops: Loop[]): SpaceGroup | null {
  const magLoop = magneticLoop(loops, "operation");
  if (!magLoop) return null;
  const read = (loop: Loop, item: string) => {
    const xyz = loop.headers.findIndex(h => magTag(h).includes(item));
    return loop.rows.map(row => parseMagneticSymmetryOperation(row[xyz >= 0 ? xyz : row.length - 1]!));
  };
  const representatives = read(magLoop, "magn_operation_xyz");
  const centLoop = magneticLoop(loops, "centering");
  const centerings = centLoop ? read(centLoop, "magn_centering_xyz") : [];

  // The full group, deduped mod lattice. θ must be part of the key: an
  // operation and its anti-operation share a rotation and translation and would
  // otherwise collapse onto each other, halving a black-and-white group.
  const operations: SymmetryOperation[] = [];
  const seen = new Set<string>();
  for (const rep of representatives) {
    for (const c of centerings.length > 0 ? centerings : [IDENTITY_OPERATION]) {
      const op = composeOperations(c, rep);
      const key = `${operationKey(op)}|${op.timeReversal ?? 1}`;
      if (seen.has(key)) continue;
      seen.add(key);
      operations.push(op);
    }
  }
  // Only strip surrounding double-quotes; apostrophes are part of BNS names.
  const bns = items.get("_space_group_magn.name_bns")?.replace(/^"|"$/g, "");
  const parent = items.get("_parent_space_group.name_h-m_alt")?.replace(/^"|"$/g, "");
  return {
    operations,
    ...(bns !== undefined ? { hermannMauguin: bns } : parent !== undefined ? { hermannMauguin: parent } : {}),
  };
}

/** Parse the `_atom_site_moment` loop into magnetic moments (μ_B, crystal axes). */
function parseMoments(loops: Loop[], readings: string[]): MagneticMoment[] {
  const momLoop = findLoop(loops, (h) => h.some((k) => magTag(k).includes("atom_site_moment_label")));
  if (!momLoop) return [];
  const col = (needle: string): number =>
    momLoop.headers.findIndex((h) => magTag(h).includes(needle));
  const iLabel = col("atom_site_moment_label");
  const axes = ["crystalaxis_x", "crystalaxis_y", "crystalaxis_z"].map(col);

  const moments: MagneticMoment[] = [];
  for (const row of momLoop.rows) {
    const momentReadings: string[] = [];
    const number = rowNumber(momLoop, row, row[iLabel]!, momentReadings);
    const components = axes.map(i => i >= 0 ? number(i) : 0) as [number, number, number];
    // Skip zero moments (e.g. non-magnetic atoms listed with 0,0,0).
    if (components[0] === 0 && components[1] === 0 && components[2] === 0) continue;
    readings.push(...momentReadings);
    moments.push({ siteLabel: iLabel >= 0 ? row[iLabel]! : "", frame: "crystallographic", components });
  }
  return moments;
}

export interface MagneticCifResult {
  readonly structure: StructureModel;
  readonly magnetic: MagneticModel | null;
  /** The sites moved onto their special positions (parseCifWithSnaps). */
  readonly snapped: readonly SiteSnap[];
  /** The sites where MATERIA's own loop and the type symbol disagree (parseCifWithSnaps), or null. */
  readonly symbolNote: string | null;
  readonly numberNote: string | null;
  readonly labelNote?: string;
}

/**
 * Parse a magnetic CIF (mCIF): the crystal structure plus, when present, a
 * MagneticModel built from the BNS symmetry operations and moment loop. The
 * structure's space group is set to the magnetic operations (spatial parts);
 * time-reversal flags are retained on each operation.
 */
export function parseMagneticCif(text: string, id = "structure", options: CifParseOptions = {}): MagneticCifResult {
  return readCif(text, id, options, true);
}

function readCif(text: string, id: string, options: CifParseOptions, readMagnetic: boolean): MagneticCifResult {
  const { items, loops } = parseCifBlocks(text);
  const name = phaseName(items);
  const magSg = readMagnetic ? parseMagneticSpaceGroup(items, loops) : null;
  const readings: string[] = [];
  const cell = parseCell(items, readings);
  const cellSu = readMagnetic ? undefined : parseCellSu(items);
  const { sites, labelNote, symbolNote, converted, partial } = parseSites(items, loops, cell, readings);
  // The sites on their special positions under the group the structure carries (the BNS group's spatial parts for an mCIF).
  const { structure, snapped, adpNote } = placedSites({
    id,
    name,
    cell,
    ...(cellSu ? { cellSu } : {}),
    spaceGroup: magSg ?? parseSpaceGroup(items, loops, cell, options.spaceGroupSetting),
    sites,
  }, converted, partial);
  // Moments are only used with the BNS operations below, so a file without
  // them never has its moment loop read. diffpy's explicit-P1 mCIFs declare a
  // symmform column that no row fills; their structure reads, as before.
  const moments = magSg ? parseMoments(loops, readings) : [];
  // Carry the BNS operations on the magnetic model: the structure factor then
  // expands each moment over the magnetic group with position deduplication.
  // Without them it falls back to the legacy no-dedup expansion, which
  // over-counts special positions by their stabilizer order — sites of
  // different multiplicity (e.g. Mn₃Ga 350 K: 8g and 4c Mn) get *different*
  // spurious factors and the relative magnetic intensities come out wrong.
  const magnetic: MagneticModel | null =
    magSg && moments.length > 0
      ? { id: `${id}-mag`, structureId: id, propagation: [[0, 0, 0]], moments, operations: magSg.operations }
      : null;
  const lists = magSg ? [magneticLoop(loops, "operation"), magneticLoop(loops, "centering")] : [symmetryLoop(loops)];
  const numberNote = joinNotes(numberNoteOf(readings, adpNote), shiftNoteOf(lists, structure.spaceGroup.operations.length));
  return { structure, magnetic, snapped, symbolNote, numberNote, ...(labelNote && { labelNote }) };
}

/**
 * A CIF's data block as its tags and loops: the block parseCif reads (the
 * first with atom sites), tags in lower case, values as written (quotes
 * removed). For readers of a CIF's other items, such as an ISODISTORT mode
 * CIF's (modeCif.ts). A loop whose values do not fill whole rows carries the
 * reason in `malformed`.
 */
export function readCifBlock(text: string): {
  readonly items: ReadonlyMap<string, string>;
  readonly loops: readonly { readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly malformed?: string }[];
} {
  const { items, loops } = parseCifBlocks(text);
  return { items, loops: loops.map((l) => ({ headers: l.headers.map((h) => h.toLowerCase()), rows: l.rows, ...(l.malformed ? { malformed: l.malformed } : {}) })) };
}
