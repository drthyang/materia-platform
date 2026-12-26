/**
 * A table of numbers in a text file, read one way for every reader of columns
 * (powder x y σ, reduced PDF, a plain h k l I σ list): which character
 * separates the columns, and whether a comma is a decimal comma.
 *
 * A comma has three meanings in data files: the separator of a CSV file, the
 * decimal comma ("10,02"), and the thousands separator ("1,234"). Splitting at
 * commas and spaces together read `10,02 1234 35` as x = 10, y = 2, σ = 1234,
 * and `10.02,,35` as y = 35. So the whole table is looked at first:
 *
 *  - **`;` anywhere**: it separates the columns.
 *  - **No comma**: tabs or spaces separate them.
 *  - **Commas and nothing else between the numbers**: commas separate them.
 *  - **Commas inside numbers**, the columns separated by `;`, tabs or spaces:
 *    decimal commas, where the file shows it without doubt. No number has more
 *    than one or a decimal point, and at least one cannot be a thousands
 *    separator ("10,02", "0,125"). Where only spaces separate the columns every
 *    number needs its comma too (an h k l list's indices do not): with `;` or a
 *    tab, whole counts may stand beside them (`10,02;1234;35`).
 *  - **Commas and decimal points**, the columns separated by `;` or tabs: the
 *    point is the decimal mark, so a comma that groups three digits
 *    ("1,234.0") is a thousands separator.
 *  - **Anything else with a comma is refused**, with the line: a file is not
 *    read by a guess.
 *
 * A remark after the numbers ("10.10 1269 37 peak, strong") is taken away first.
 *
 * A field is a number or it is not there: an empty field in some rows is a
 * missing value and is never skipped over, at the start of a line or between
 * two tabs either, so the columns after it keep their places. A column that is
 * empty in EVERY row is layout (a tab before each line, two tabs that line up
 * the columns, a separator that closes each line) and is no column, unless the
 * file's own labels count it (`labels`). In a table separated by spaces an empty
 * field cannot be seen, but the row is short: a row whose number of columns is
 * not the table's is left out. Where that is more than one row in ten the
 * columns are not clear, and the file is refused.
 *
 * What no reader can tell is left: one character with two jobs in a table where
 * no number shows it. `9,50,535,231,25` is five whole numbers, or 9.50,
 * 535.231 and 25. It shows, and is refused, as soon as a second piece starts
 * with a zero ("10,02"), the first column stands still, there are only two
 * columns of whole numbers ("10,5", "1,234"), or the rows differ in length. A space inside
 * a number ("9.50 21 812.225") is not looked for: a file without a comma is
 * read as its spaces and tabs separate it.
 *
 * What a row without a needed value means is the caller's: every row is given
 * back, and `leftOutText` says which were left out.
 */

/** A row of the table: a line that starts with a number, or any other line between the first and the last of them. */
export interface TableRow {
  /** Line number in the file, from 1. */
  readonly line: number;
  readonly text: string;
  /** The fields in their columns; undefined: empty, or not a finite number. */
  readonly values: readonly (number | undefined)[];
  /** The row has the table's number of columns: only then is a field's column known. False for a line that starts with a word. */
  readonly fits: boolean;
}

export interface NumberTable {
  readonly columns: number;
  readonly rows: readonly TableRow[];
}

/** A row of the file that gave no point. */
export interface LeftOutRow {
  readonly line: number;
  readonly text: string;
}

export interface NumberTableOptions {
  /** Leading columns of whole numbers (h k l), which carry no decimal comma. Default 0. */
  readonly wholeColumns?: number;
  /** How many columns the file's own labels name: an empty one among them is a column without values, not layout. */
  readonly labels?: number;
}

/** More rows than this fraction with another number of columns: the columns are not clear. */
const ODD_ROWS = 0.1;

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
/** "1,234.0": commas that group three digits. */
const GROUPED = /^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;
const COMMA_NUMBER = /^[+-]?(\d+,?\d*|,\d+)([eE][+-]?\d+)?$/;
/** "1,234": a number a thousands separator could have written. */
const THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/;
/** A row of data starts with a number (or an empty first field, or a NaN). */
const STARTS_AS_DATA = /^([+-]?[.,;\s]*\d|[+-]?(nan|inf(inity)?)(?=[\s,;]|$))/i;

const short = (text: string): string => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

/** Whether a line belongs to a table: it starts with a number or an empty first field, not with a word such as "2theta". */
export function isTableRow(line: string): boolean {
  if (!STARTS_AS_DATA.test(line)) return false;
  const lead = line.match(/^[^\s;,]*/)![0];
  return !/[a-z]/i.test(lead) || /^[+-]?(nan|inf(inity)?|[\d.]+[ed][+-]?\d+)$/i.test(lead);
}

/** What a comma inside a field is. */
type CommaInside = "none" | "decimal" | "thousands";

function numberOf(field: string, comma: CommaInside): number | undefined {
  const plain = comma === "decimal" ? (COMMA_NUMBER.test(field) ? field.replace(",", ".") : "") : comma === "thousands" && GROUPED.test(field) ? field.replaceAll(",", "") : field;
  if (!NUMBER.test(plain)) return undefined;
  const v = Number(plain);
  return Number.isFinite(v) ? v : undefined;
}

/** The longest row's length, by a loop (300 000 rows overflow a spread into Math.max). */
const longest = (rows: readonly (readonly string[])[]): number => rows.reduce((m, r) => Math.max(m, r.length), 0);

/** The commonest value, the larger of two as common. */
function mode(values: readonly number[]): number {
  const n = new Map<number, number>();
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  let best = 0;
  let count = 0;
  for (const [v, c] of n) if (c > count || (c === count && v > best)) { best = v; count = c; }
  return best;
}

/** The line without a remark after its numbers: from the first word that follows two numbers or more. A field with a digit in it is a damaged number, not a word. */
function withoutRemark(line: string): string {
  for (const m of line.matchAll(/\s([a-zµ(][^\d\s,;]*)(?=[\s,;]|$)/gi)) {
    if (/^(nan|inf(inity)?)$/i.test(m[1]!)) continue;
    const before = line.slice(0, m.index);
    if ((before.match(/\d[^\s,;]*/g) ?? []).length >= 2) return before;
    return line;
  }
  return line;
}

interface Line { readonly line: number; readonly raw: string; readonly text: string }

const refuse = (l: Line, why: string): never => { throw new Error(`Line ${l.line} (“${short(l.text)}”): ${why}`); };

const COMMA_RULE = "Decimal commas are read where semicolons or tabs separate the columns, or spaces if every number has a comma. Save the file so, or with decimal points, and load it again.";

/** The fields between tabs and spaces: spaces, with a tab among them or not, are one separator; a second tab, or one at the start of the line, leaves an empty field. */
const spacedFields = (raw: string): string[] => raw.split("\t").flatMap((part) => (part.trim() === "" ? [""] : part.trim().split(/\s+/)));

/** The rows without the columns that are empty in every one of them, down to the columns the labels name; and without a separator that closes only some rows. */
function withoutLayout(lines: readonly Line[], rows: readonly (readonly string[])[], opts: NumberTableOptions): string[][] {
  const fields = rows.map((r) => r.map((f) => f.trim()));
  const width = longest(fields);
  const empty = Array.from({ length: width }, (_, c) => fields.every((r) => (r[c] ?? "") === ""));
  const first = empty.indexOf(false);
  const last = empty.lastIndexOf(false);
  // The outer ones first: what stands before the first number or after the last is layout before a column between two is.
  const drop = [...empty.keys()].filter((c) => empty[c]).sort((a, b) => Number(a > first && a < last) - Number(b > first && b < last) || a - b).slice(0, Math.max(0, opts.labels === undefined ? width : width - opts.labels));
  const need = Math.max(2, (opts.wholeColumns ?? 0) + 1);
  if (drop.length > 0 && width - drop.length < need) {
    const left = width - drop.length;
    refuse(lines[0]!, `without the columns that are empty in every line the file has ${left} column${left === 1 ? "" : "s"} of numbers, and ${need} are needed.`);
  }
  const kept = drop.length === 0 ? fields : fields.map((r) => r.filter((_, c) => !drop.includes(c)));
  const columns = Math.max(mode(kept.map((r) => r.length)), opts.labels ?? 0);
  return kept.map((r) => {
    let n = r.length;
    while (n > columns && r[n - 1] === "") n--;
    return n === r.length ? r : r.slice(0, n);
  });
}

/** Refuse a table whose numbers carry commas that need not be decimal commas. `everyNumber`: each number needs one, but for the first `whole` columns. */
function checkDecimalCommas(lines: readonly Line[], fields: readonly (readonly string[])[], everyNumber: boolean, whole: number): void {
  let sure = false;
  fields.forEach((row, i) => row.forEach((f, c) => {
    if (!/\d/.test(f)) return;
    const commas = f.split(",").length - 1;
    if (commas > 1) refuse(lines[i]!, `“${f}” has more than one comma, so its commas are thousands separators or column separators. ${COMMA_RULE}`);
    if (f.includes(".")) refuse(lines[i]!, `the file has both decimal points and commas inside its columns. ${COMMA_RULE}`);
    if (everyNumber && commas === 0 && c >= whole) refuse(lines[i]!, `“${f}” has no comma and other numbers of the file have one, so a comma can be a decimal comma, a thousands separator or a column separator. ${COMMA_RULE}`);
    if (commas === 1 && !THOUSANDS.test(f)) sure = true;
  }));
  if (!sure) refuse(lines.find((l) => l.text.includes(","))!, `every comma has three digits after it, so it can be a thousands separator as well as a decimal comma. ${COMMA_RULE}`);
}

/** Refuse columns between commas that look like the pieces of one number, cut at its decimal comma or its thousands separator. */
function checkPieces(lines: readonly Line[], fields: readonly (readonly string[])[], bare: boolean, whole: number): void {
  const why = `and commas separate the columns too. ${COMMA_RULE}`;
  // "10,02" and "4,000.00", cut in two, leave a second piece that starts with a zero, as no number of its own is written.
  fields.forEach((row, i) => row.forEach((f, c) => {
    if (c <= whole || !/^[+-]?\d[\d.]*$/.test(row[c - 1]!)) return;
    if (/^0\d+$/.test(f) || (/^0\d\d\.\d*$/.test(f) && /^[+-]?[1-9]\d{0,2}$/.test(row[c - 1]!))) {
      refuse(lines[i]!, `“${row[c - 1]},${f}” looks like one number with a decimal comma or a thousands separator, ${why}`);
    }
  }));
  if (whole > 0) return; // h repeats from row to row
  // Two whole numbers with nothing but a comma between them: 1,234 2,345 3,456, or 10,5 11,25 12,375, is one column as well as two.
  if (bare && fields.every((r) => r.length === 2 && /^[+-]?\d+$/.test(r[0]!) && /^\d+$/.test(r[1]!))) {
    refuse(lines[0]!, `“${fields[0]!.join(",")}” can be one number with a decimal comma or two columns, and no line of the file shows which. Separate the columns with semicolons, tabs or spaces, and load it again.`);
  }
  // The rest of the cut numbers: 10,2 10,4 10,6 … leaves a first column that stands still. With decimal points in the file
  // the comma is no decimal comma, and only groups of three digits behind it (4,250.10 4,251.10 …) can be a number's rest.
  if (fields.some((r) => r.some((f) => /\d\.|\.\d/.test(f))) && !fields.every((r) => /^[1-9]\d{0,2}$/.test(r[0]!) && /^\d{3}(\.\d*)?$/.test(r[1] ?? ""))) return;
  const stands = fields.filter((r, i) => i > 0 && r[0] !== "" && r[0] === fields[i - 1]![0]).length;
  if (fields.length > 2 && stands > (fields.length - 1) / 2) refuse(lines[1]!, `the first column repeats “${fields[1]![0]}” from line to line, so it looks like the first part of a number with a decimal comma or a thousands separator, ${why}`);
}

/** Commas beside decimal points, the columns separated by `;` or tabs: the points are the decimal marks, and the commas may only group three digits. */
function checkThousands(lines: readonly Line[], fields: readonly (readonly string[])[]): void {
  fields.forEach((row, i) => {
    const f = row.find((v) => v.includes(",") && /\d/.test(v) && !GROUPED.test(v));
    if (f !== undefined) refuse(lines[i]!, `the file has decimal points, and the comma in “${f}” is not a thousands separator either. ${COMMA_RULE}`);
  });
}

/**
 * Read the lines of a table. Lines that start with a word are the caller's
 * (a header, column labels); comments (`#`, `!`) and blank lines are no rows.
 * Throws where the columns or the commas are not clear.
 */
export function readNumberTable(source: readonly { readonly line: number; readonly text: string }[], opts: NumberTableOptions = {}): NumberTable {
  const whole = opts.wholeColumns ?? 0;
  const lines: Line[] = [];
  const strays: Line[] = [];
  for (const { line, text } of source) {
    const raw = withoutRemark(text.replace(/[#!].*$/, ""));
    const trimmed = raw.trim();
    if (isTableRow(trimmed)) lines.push({ line, raw, text: trimmed });
    else if (trimmed !== "" && lines.length > 0) strays.push({ line, raw, text: trimmed });
  }
  if (lines.length === 0) return { columns: 0, rows: [] };
  // Words below the last row are a footer ("END", "Total counts 12345"), as those above the first are a header.
  const lastRow = lines[lines.length - 1]!.line;
  const between = strays.filter((s) => s.line < lastRow || !/^[a-zµ]+(?=[^\w]|$)/i.test(s.text));

  const commas = lines.some((l) => l.text.includes(","));
  let fields: string[][];
  let comma: CommaInside = "none";
  const inside = (everyNumber: boolean): void => {
    if (!commas) return;
    if (!everyNumber && fields.some((r) => r.some((f) => f.includes(".") && /\d/.test(f)))) {
      checkThousands(lines, fields);
      comma = "thousands";
    } else {
      checkDecimalCommas(lines, fields, everyNumber, whole);
      comma = "decimal";
    }
  };
  // Commas separate the columns where nothing is left between the numbers once the space beside each comma is taken away.
  const joined = lines.map((l) => l.text.replace(/\s*,\s*/g, ","));
  if (lines.some((l) => l.text.includes(";"))) {
    fields = withoutLayout(lines, lines.map((l) => l.text.split(";")), opts);
    inside(false);
  } else if (commas && !joined.some((l) => /\s/.test(l))) {
    const bare = lines.find((l) => /\d,\d/.test(l.text));
    const spaced = (l: Line): boolean => /\d, +[\d+.-]/.test(l.text);
    const mixed = lines.filter((l) => /\d,\d/.test(l.text) && spaced(l));
    const points = lines.some((l) => /\d\.|\.\d/.test(l.text));
    // With a decimal point in the file a comma is no decimal comma, and the space after some commas means nothing. Only where
    // every comma without one groups three digits ("9.50, 21,812.225") can it stand inside a number.
    const grouped = mixed.length > 0 && mixed.every((l) => l.text.split(/,\s+/).every((f) => !f.includes(",") || GROUPED.test(f)));
    const both = points ? (grouped ? mixed[0] : undefined) : (mixed[0] ?? (lines.some(spaced) ? bare : undefined));
    if (both) refuse(both, `some of the file's commas have a space after them and some have none, so a comma can stand inside a number. ${COMMA_RULE}`);
    fields = withoutLayout(lines, joined.map((l) => l.split(",")), opts);
    checkPieces(lines, fields, bare !== undefined, whole);
  } else {
    if (commas) {
      const at = joined.findIndex((l) => l.includes(",") && !/\s/.test(l));
      if (at >= 0) refuse(lines[at]!, `commas alone separate its numbers, and spaces separate those of line ${lines[joined.findIndex((l) => /\s/.test(l))]!.line}. ${COMMA_RULE}`);
      const mixed = lines.find((l) => /\s,|,\s/.test(l.text));
      if (mixed) refuse(mixed, `commas and spaces both stand between its numbers, so a comma or a space can also stand inside one. ${COMMA_RULE}`);
    }
    const tabbed = lines.every((l) => l.raw.includes("\t")) && lines.every((l) => l.raw.split("\t").every((f) => !/\S\s+\S/.test(f)));
    fields = withoutLayout(lines, lines.map((l) => spacedFields(l.raw)), opts);
    inside(!tabbed);
  }

  const columns = mode(fields.map((f) => f.length));
  const odd = fields.flatMap((f, i) => (f.length !== columns ? [i] : []));
  if (odd.length > 1 && odd.length > ODD_ROWS * fields.length) {
    const i = odd[0]!;
    refuse(lines[i]!, `it has ${fields[i]!.length} column${fields[i]!.length === 1 ? "" : "s"} where most lines have ${columns}, and ${odd.length} of the ${fields.length} lines differ from them, so it is not clear which number belongs to which column. Leave no field empty, use no thousands separator between commas or spaces, and load the file again.`);
  }
  return {
    columns,
    rows: [
      ...fields.map((f, i) => ({ line: lines[i]!.line, text: lines[i]!.text, values: f.map((v) => numberOf(v, comma)), fits: f.length === columns })),
      ...between.map((s) => ({ line: s.line, text: s.text, values: [], fits: false })),
    ].sort((a, b) => a.line - b.line),
  };
}

/** The lines of a text with their numbers. */
export function numberedLines(text: string): { line: number; text: string }[] {
  return text.split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t }));
}

/** True when the abscissa strictly falls from the first row to the last: the file is written from its high end down. */
export function strictlyFalls(x: readonly number[]): boolean {
  return x.length >= 2 && x.every((v, i) => i === 0 || v < x[i - 1]!);
}

/** "3 rows left out (lines 17, 40 and 52)"; "" when none is. */
export function leftOutText(rows: readonly LeftOutRow[]): string {
  if (rows.length === 0) return "";
  const at = rows.slice(0, 3).map((r) => String(r.line));
  const lines = rows.length === 1 ? `line ${at[0]}` : rows.length > 3 ? `lines ${at.join(", ")}, …` : `lines ${at.slice(0, -1).join(", ")} and ${at.at(-1)}`;
  return `${rows.length} row${rows.length === 1 ? "" : "s"} left out (${lines}: a field empty, missing or not a number)`;
}

/** The same after a count of points: ", 3 rows left out (…)"; "" when none is. */
export function leftOutNote(rows: readonly LeftOutRow[]): string {
  return rows.length > 0 ? `, ${leftOutText(rows)}` : "";
}

/** The same for a tool: how many, and the first lines. */
export interface RowsLeftOut {
  readonly count: number;
  readonly lines: readonly number[];
}

export function rowsLeftOut(rows: readonly LeftOutRow[]): { rowsLeftOut?: RowsLeftOut } {
  return rows.length > 0 ? { rowsLeftOut: { count: rows.length, lines: rows.slice(0, 10).map((r) => r.line) } } : {};
}
