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
 *  - **Anything else is refused**, with the line: a file is not read by a guess.
 *
 * A field is a number or it is not there: an empty field is never skipped
 * over, so the columns after it keep their places. In a table separated by
 * spaces an empty field cannot be seen, but the row is short: a row whose
 * number of columns is not the table's is left out. Where that is more than
 * one row in ten the columns are not clear, and the file is refused (a space
 * or a comma as thousands separator does it).
 *
 * What no reader can tell is left: one character with two jobs in a table where
 * no number shows it. `9,50,535,231,25` is five whole numbers, or 9.50,
 * 535.231 and 25; `9.50 21 812.225` three numbers, or 9.50 and 21 812.225. It
 * shows, and is refused, as soon as a second piece starts with a zero
 * ("10,02"), the first column stands still, or the rows differ in length.
 *
 * What a row without a needed value means is the caller's: every row is given
 * back, and `leftOutText` says which were left out.
 */

/** A row of the table: a line that starts with a number, or any other line below the first of them. */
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
}

/** More rows than this fraction with another number of columns: the columns are not clear. */
const ODD_ROWS = 0.1;

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const COMMA_NUMBER = /^[+-]?(\d+,?\d*|,\d+)([eE][+-]?\d+)?$/;
/** "1,234": a number a thousands separator could have written. */
const THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/;
/** A row of data starts with a number (or an empty first field, or a NaN). */
const STARTS_AS_DATA = /^([+-]?[.,;\s]*\d|[+-]?(nan|inf(inity)?)(?=[\s,;]|$))/i;

const short = (text: string): string => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

/** Whether a line belongs to the table: it starts with a number, not with a word such as "2theta". */
function isData(line: string): boolean {
  if (!STARTS_AS_DATA.test(line)) return false;
  const lead = line.match(/^[^\s;,]*/)![0];
  return !/[a-z]/i.test(lead) || /^[+-]?(nan|inf(inity)?|[\d.]+[ed][+-]?\d+)$/i.test(lead);
}

function numberOf(field: string, decimalComma: boolean): number | undefined {
  if (decimalComma ? !COMMA_NUMBER.test(field) : !NUMBER.test(field)) return undefined;
  const v = Number(decimalComma ? field.replace(",", ".") : field);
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

/** The fields up to the first word after two of them, a remark at the end of a row. A field with a digit in it is a damaged number, not a word. */
function beforeWords(fields: readonly string[]): string[] {
  const at = fields.findIndex((f, i) => i >= 2 && /^[a-zµ(][^\d]*$/i.test(f) && !/^(nan|inf(inity)?)$/i.test(f));
  return at < 0 ? [...fields] : fields.slice(0, at);
}

interface Line { readonly line: number; readonly raw: string; readonly text: string }

const refuse = (l: Line, why: string): never => { throw new Error(`Line ${l.line} (“${short(l.text)}”): ${why}`); };

const COMMA_RULE = "Decimal commas are read where semicolons or tabs separate the columns, or spaces if every number has a comma. Save the file so, or with decimal points, and load it again.";

/**
 * Tab-separated rows. Two tabs in a row are an empty field, except where they
 * line up the columns: in every row, or in rows that have the table's columns
 * without them.
 */
function tabFields(lines: readonly Line[]): string[][] {
  const rows = lines.map((l) => l.raw.split("\t").map((f) => f.trim()));
  const width = longest(rows);
  const used = Array.from({ length: width }, (_, c) => rows.some((r) => (r[c] ?? "") !== ""));
  if (used.includes(false)) return rows.map((r) => r.filter((_, c) => used[c]));
  const full = mode(rows.filter((r) => !r.includes("")).map((r) => r.length));
  return rows.map((r) => {
    const kept = r.filter((f) => f !== "");
    return r.length !== full && kept.length === full ? kept : r;
  });
}

/** Rows of a separator that marks every field: columns empty in every row at either end (a separator that closes each line) are not columns. */
function markedFields(lines: readonly Line[], separator: "," | ";"): string[][] {
  const rows = lines.map((l) => l.text.split(separator).map((f) => f.trim()));
  let last = longest(rows);
  while (last > 1 && rows.every((r) => (r[last - 1] ?? "") === "")) last--;
  let first = 0;
  while (first < last - 1 && rows.every((r) => (r[first] ?? "") === "")) first++;
  return rows.map((r) => r.slice(first, last));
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

/** Refuse columns that look like the pieces of one number, cut at its decimal comma or its thousands separator. */
function checkPieces(lines: readonly Line[], fields: readonly (readonly string[])[], separator: string, whole: number): void {
  // "10,02" and "4,000.00", cut in two, leave a second piece that starts with a zero, as no number of its own is written.
  fields.forEach((row, i) => row.forEach((f, c) => {
    if (c <= whole || !/^\d[\d.]*$/.test(row[c - 1]!)) return;
    if ((separator === "," && /^0\d+$/.test(f)) || (/^0\d\d(\.\d*)?$/.test(f) && /^[1-9]\d{0,2}$/.test(row[c - 1]!))) {
      refuse(lines[i]!, `“${row[c - 1]}${separator}${f}” looks like one number with a decimal comma or a thousands separator, and the same character separates the columns. ${COMMA_RULE}`);
    }
  }));
  if (whole > 0) return; // h repeats from row to row
  // The rest of the cut numbers: 10,2 10,4 10,6 … leaves a first column that stands still.
  const stands = fields.filter((r, i) => i > 0 && r[0] !== "" && r[0] === fields[i - 1]![0]).length;
  if (fields.length > 2 && stands > (fields.length - 1) / 2) refuse(lines[1]!, `the first column repeats “${fields[1]![0]}” from line to line, so it looks like the first part of a number with a decimal comma or a thousands separator. ${COMMA_RULE}`);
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
    const raw = text.replace(/[#!].*$/, "");
    const trimmed = raw.trim();
    if (isData(trimmed)) lines.push({ line, raw, text: trimmed });
    else if (trimmed !== "" && lines.length > 0) strays.push({ line, raw, text: trimmed });
  }
  if (lines.length === 0) return { columns: 0, rows: [] };

  const semicolons = lines.some((l) => l.text.includes(";"));
  const commas = lines.some((l) => l.text.includes(","));
  let fields: string[][];
  let decimalComma = false;
  let separator = " ";
  if (semicolons) {
    fields = markedFields(lines, ";");
    separator = ";";
    decimalComma = commas;
  } else {
    // Commas separate the columns where nothing is left between the numbers once the space beside each comma is taken away.
    const joined = lines.map((l) => ({ ...l, text: l.text.replace(/\s*,\s*/g, ",") }));
    const spaced = joined.filter((l) => /\s/.test(l.text));
    const several = joined.filter((l) => /[\s,]/.test(l.text));
    if (commas && spaced.length === 0) {
      const inside = lines.find((l) => /\d,\d/.test(l.text));
      if (inside && lines.some((l) => /\d, +[\d+.-]/.test(l.text))) refuse(inside, `some of the file's commas have a space after them and some have none, so a comma can stand inside a number. ${COMMA_RULE}`);
      fields = markedFields(joined, ",");
      separator = ",";
    } else {
      if (commas) {
        const other = several.find((l) => !/\s/.test(l.text));
        if (other) refuse(other, `commas alone separate its numbers, and spaces separate those of line ${spaced[0]!.line}. ${COMMA_RULE}`);
        const both = lines.find((l) => /\s,|,\s/.test(l.text));
        if (both) refuse(both, `commas and spaces both stand between its numbers, so a comma or a space can also stand inside one. ${COMMA_RULE}`);
      }
      const tabbed = lines.every((l) => l.raw.includes("\t")) && lines.every((l) => l.raw.split("\t").every((f) => !/\S\s+\S/.test(f)));
      fields = tabbed ? tabFields(lines) : lines.map((l) => beforeWords(l.text.split(/\s+/)));
      if (tabbed) separator = "\t";
      decimalComma = commas;
    }
  }
  if (decimalComma) checkDecimalCommas(lines, fields, separator === " ", whole);
  else checkPieces(lines, fields, separator, whole);

  const columns = mode(fields.map((f) => f.length));
  const odd = fields.flatMap((f, i) => (f.length !== columns ? [i] : []));
  if (odd.length > 1 && odd.length > ODD_ROWS * fields.length) {
    const i = odd[0]!;
    refuse(lines[i]!, `it has ${fields[i]!.length} column${fields[i]!.length === 1 ? "" : "s"} where most lines have ${columns}, and ${odd.length} of the ${fields.length} lines differ from them, so it is not clear which number belongs to which column. Leave no field empty, use no thousands separator, and load the file again.`);
  }
  return {
    columns,
    rows: [
      ...fields.map((f, i) => ({ line: lines[i]!.line, text: lines[i]!.text, values: f.map((v) => numberOf(v, decimalComma)), fits: f.length === columns })),
      ...strays.map((s) => ({ line: s.line, text: s.text, values: [], fits: false })),
    ].sort((a, b) => a.line - b.line),
  };
}

/** The lines of a text with their numbers. */
export function numberedLines(text: string): { line: number; text: string }[] {
  return text.split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t }));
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
