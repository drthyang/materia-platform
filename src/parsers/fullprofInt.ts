/**
 * Reader for the FullProf **single-crystal integrated-intensity** format
 * (`.int`, `ABS(Irf) = 4`) — the reflection list produced by DataRed / HB-3A /
 * D9 / D19 pipelines and consumed by FullProf and Mag2Pol. The format itself
 * (its reflection type, Fortran-format field machinery, and the **writer**)
 * lives in [`core/export/fullprofInt.ts`](../core/export/fullprofInt.ts): core
 * may not import a parser, so the shared pieces live in core and this reader
 * imports them. Layout (FullProf manual, "CODFILn.hkl, CODFIL.int or HKLn.hkl"
 * section; verified against real HB-3A files, 2026-07):
 *
 *   line 1 : free-text title
 *   line 2 : Fortran format for the reflection rows, e.g. `(3i4,2f8.2,i4,3f8.4)`
 *   line 3 : R_lambda  Itypdata  Ipow      (free format)
 *            Itypdata: 0 = F²/σ(F²) input, 1 = F/σ(F), which "are transformed
 *            internally" to F²: so here (`squaredF`), and `iObs` is F² always.
 *            A negative F is the negative intensity −F²; a list of F with phase
 *            signs is refused.
 *            Ipow: 0 = single crystal; 1 = twinned, where a row with Gobs < 0
 *            adds to the next positive observation: refused when there is one,
 *            as HKLF 5 is, and so are rows of several codes (one per domain in
 *            the manual's example); 2 = powder integrated intensities Σ j·Lp·F²: refused,
 *            they are not F². Another value of either is refused.
 *   [k-variant only]
 *     next : Nk — the number of propagation vectors (free format)
 *     next : Nk lines `nv k1 k2 k3` (ordinal + components, free format)
 *   data   : one reflection per line, fixed-width per the declared format:
 *            h k l [nv] Gobs σ(Gobs) [cod] [trailing coefficients]
 *
 * The satellite convention is **addition**: a row with k index `nv` is the
 * reflection H + k_nv (the −k satellite is a separate positive ordinal in the
 * k list — no source documents a signed per-row index). The k variant is
 * detected from the declared format: four leading integer fields (`4i…`) mean
 * an `nv` column follows `l`; three mean a plain nuclear file. The count line
 * is read free-format (tolerates both the left-justified real-file layout and
 * the `(32x,i2)` layout documented for the older Irf<4 family).
 *
 * The field widths are taken from the *declared* Fortran format on line 2, so
 * the reader adapts to the width variants across datasets rather than assuming
 * fixed columns; the writer re-emits through the same declared format, making
 * parse → write byte-stable on files this writer produced.
 */

import {
  parseFortranFields,
  leadingIntCount,
  MAX_K_VECTORS,
  satelliteAt,
  vectorText,
  type FullProfIntField,
  type FullProfIntReflection,
} from "@/core/export/fullprofInt";
import { refusePhaseSign, squaredF, squaredFromOf, squaredFromText, type SquaredFrom } from "@/core/diffraction/squaredF";
import type { Vec3 } from "@/core/math/types";

/** One malformed-input diagnostic: where, what was expected, what was found. */
export interface FullProfIntProblem {
  /** 1-based line number in the input text. */
  readonly line: number;
  readonly expected: string;
  readonly found: string;
}

/** A parsed reflection row; satellites carry their 1-based k-list ordinal.
 *  Defined with the format in core (see the module header). */
export type { FullProfIntReflection };

export interface FullProfIntParse {
  readonly reflections: FullProfIntReflection[];
  /** Declared propagation vectors (k variant only), in file (ordinal) order. */
  readonly kVectors?: Vec3[];
  /** Wavelength (Å) from the R_lambda line, if present. */
  readonly wavelength?: number;
  /** Itypdata flag from the wavelength line (0 = F², 1 = F), if present. `reflections` are F² with either. */
  readonly itypdata?: number;
  /** Ipow flag from the wavelength line (0/1/2), if present. */
  readonly ipow?: number;
  /** The file lists F (Itypdata 1), squared on reading: how many of the F were negative. */
  readonly fromF?: SquaredFrom;
  /** The declared Fortran format line, verbatim (for round-trip re-emission). */
  readonly format: string;
  readonly title: string;
  /** Rows skipped as unparseable (diagnostic; see `problems` for details). */
  readonly skipped: number;
  /** Of `skipped`, the `0 0 0` forward-beam rows dropped by `skipForwardBeam`. */
  readonly forwardBeamSkipped: number;
  /** Line-numbered diagnostics for every skipped/suspect input line. */
  readonly problems: FullProfIntProblem[];
}

/** Slice a line into values by fixed field widths (per the declared format). */
function sliceByFields(line: string, fields: readonly FullProfIntField[]): (number | null)[] {
  const out: (number | null)[] = [];
  let col = 0;
  for (const f of fields) {
    const raw = line.slice(col, col + f.width);
    col += f.width;
    if (f.kind === "x") continue;
    const t = raw.trim();
    if (t === "") { out.push(null); continue; }
    const v = Number(t);
    // Normalize the writer artifact "-0" (seen in real HB-3A files) to plain 0.
    out.push(Number.isFinite(v) ? (v === 0 ? 0 : v) : null);
  }
  return out;
}

const isBlank = (line: string): boolean => line.trim() === "" || line.trim().startsWith("!");

/** The fields of a line in Fortran's free format, apart by blanks or by a comma with blanks around it, before a `!` comment: "" where two commas leave one empty. */
function freeFields(line: string): string[] {
  const body = line.split("!")[0]!.trim();
  return body === "" ? [] : body.split(/\s*,\s*|\s+/);
}

/** A number as Fortran reads one: `1.5`, `-.5`, `1.5d0`, `1.5E-3`; not `0x1`, `1/2` or a word. */
const FORTRAN_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/;

/**
 * The numbers of line `at` in Fortran's free format: `2*0` for two zeros. The
 * first `count` (all when absent) must be numbers: a field left empty, which
 * Fortran reads as "keep the value it had", and anything Fortran does not read
 * as a number are refused by name. Beyond them a read of `count` values stops.
 */
function freeFormat(line: string, at: number, count = Infinity): number[] {
  const out: number[] = [];
  for (const field of freeFields(line)) {
    if (out.length >= count) break;
    const [, times, value] = /^(?:(\d+)\*)?(.*)$/.exec(field)!;
    if (value === "") throw new Error(`FullProf .int: line ${at}: a field is left empty in "${line.trim()}". Fortran reads it as the value the variable had before, which MATERIA does not guess: write every number.`);
    if (!FORTRAN_NUMBER.test(value!)) throw new Error(`FullProf .int: line ${at}: "${value}" in "${line.trim()}" is not a number as Fortran reads one.`);
    const v = Number(value!.replace(/[dD]/, "e"));
    for (let i = 0; i < Math.min(times === undefined ? 1 : Number(times), MAX_K_VECTORS); i++) out.push(v);
  }
  return out;
}

const FORMAT_RE = /^\s*\([0-9ifegaxIFEGAX.,\s]+\)\s*$/;

/** True for text that looks like a FullProf single-crystal `.int` file. */
export function looksLikeFullProfInt(text: string): boolean {
  const lines = text.split(/\r?\n/, 6);
  return lines.some((l) => FORMAT_RE.test(l) && /[if]\d/i.test(l));
}


/** Refuse, by name, what line 3 says and MATERIA does not read. */
function refuseFlags(line: number, itypdata: number | undefined, ipow: number | undefined): void {
  const where = `FullProf .int: line ${line} gives`;
  if (ipow === 2) throw new Error(`${where} Ipow = 2: powder integrated intensities, each a sum of multiplicity × Lorentz-polarization × F² over the reflections of a peak, not single-crystal F². MATERIA does not read them; refine the powder pattern itself.`);
  if (ipow !== undefined && ipow !== 0 && ipow !== 1) throw new Error(`${where} Ipow = ${ipow}, which FullProf's manual does not list: 0 is a single crystal, 1 a twinned one, 2 powder intensities.`);
  if (itypdata !== undefined && itypdata !== 0 && itypdata !== 1) throw new Error(`${where} Itypdata = ${itypdata}, which FullProf's manual does not list: the column after h k l is F² for 0 (F²) and F for 1 (F).`);
}

/** What there is to say of the kind of intensity a file lists: F, squared; or that line 3 does not say, and it was read as F². Null when it says F². */
export function listedText(parse: Pick<FullProfIntParse, "fromF" | "itypdata">): string | null {
  if (parse.fromF) return squaredFromText(parse.fromF);
  return parse.itypdata === undefined ? "the file does not say whether it lists F² or F (Itypdata, the second number after the format line): read as F²" : null;
}

type Placed = {
  readonly reflections: FullProfIntReflection[];
  readonly said: string | null;
  /** The one k the reflections are fundamentals about. */
  readonly k?: Vec3;
  /** The file's list, the reflections at their real indices about it: kept, to be written back as the file gave it. */
  readonly kVectors?: Vec3[];
};
const isZero = (k: Vec3): boolean => k.every((c) => c === 0);
/** Without its number in the file's list, which no longer means anything. */
const unnumbered = ({ kIndex: _k, ...r }: FullProfIntReflection): FullProfIntReflection => r;

/** Each reflection at its real indices: a satellite at H + k, which are not whole. */
export function atSatellites(parse: FullProfIntParse): Placed {
  const vectors = parse.kVectors;
  if (!vectors) return { reflections: parse.reflections, said: null };
  let n = 0;
  const reflections = parse.reflections.map((r) => {
    const k = vectors[(r.kIndex ?? 1) - 1]!;
    if (isZero(k)) return unnumbered(r);
    n++;
    const [h, kk, l] = satelliteAt(r, k);
    return { ...unnumbered(r), h, k: kk, l };
  });
  const used = vectors.filter((k, i) => !isZero(k) && parse.reflections.some((r) => (r.kIndex ?? 1) === i + 1));
  return { reflections, kVectors: vectors, said: n > 0 ? `${n} satellite${n === 1 ? "" : "s"} placed at H + k, k = ${used.map(vectorText).join(", ")}` : null };
}

/**
 * The reflections of a magnetic file as fundamentals H of satellites at H + k,
 * for the one k the supercell fit has: the first the file's rows are of. A row
 * of another vector that is the same satellite (k and k + a whole vector) moves
 * to it; one at −k is given as its Friedel opposite at +k, whose magnetic
 * intensity is the same. A row of any other k is refused.
 */
export function aboutOneK(parse: FullProfIntParse): Placed {
  const vectors = parse.kVectors;
  const first = parse.reflections[0];
  if (!vectors || !first) return { reflections: parse.reflections, said: null };
  const k = vectors[(first.kIndex ?? 1) - 1]!;
  const from = (q: Vec3): Vec3 | null => {
    const h = q.map((c, i) => c - k[i]!);
    return h.every((c) => Math.abs(c - Math.round(c)) < 1e-6) ? (h.map((c) => Math.round(c) + 0) as unknown as Vec3) : null;
  };
  let opposite = 0;
  const reflections = parse.reflections.map((r) => {
    const own = vectors[(r.kIndex ?? 1) - 1]!;
    if (own === k) return unnumbered(r);
    const q = satelliteAt(r, own);
    let at = from(q);
    if (!at) {
      at = from([-q[0], -q[1], -q[2]]);
      if (!at) throw new Error(`FullProf .int: the file has satellites of more than one propagation vector, ${vectorText(k)} and ${vectorText(own)}, and the magnetic panel fits one k. Load the satellites of one k at a time.`);
      opposite++;
    }
    return { ...unnumbered(r), h: at[0], k: at[1], l: at[2] };
  });
  return { reflections, k, said: `satellites of k = ${vectorText(k)}, as the file gives it${opposite > 0 ? `; ${opposite} at −k listed as the Friedel opposite at +k` : ""}` };
}

export interface FullProfIntParseOptions {
  /** Throw on the first structural/row problem (line + expected vs found)
   *  instead of skipping — the paired-load path uses this so a malformed file
   *  is rejected loudly rather than silently truncated. Default false. */
  readonly strict?: boolean;
  /** Skip a `0 0 0` row — the forward beam, not a Bragg reflection — counting
   *  it in `forwardBeamSkipped` (and `skipped`) and recording it in `problems`,
   *  never as a strict-mode error (the file is well-formed). Off by default:
   *  in the FullProf single-k convention a magnetic file is indexed by the
   *  fundamental of each satellite, so its `0 0 0` row IS the satellite at k
   *  and must be kept — the nuclear-file loaders opt in. A propagation-vector
   *  row (`h k l nv`) is skipped only when its k-vector is zero. */
  readonly skipForwardBeam?: boolean;
}

/**
 * Parse a FullProf single-crystal `.int` file (plain or propagation-vector
 * variant). Reads h k l [nv] I σ(I) [cod] via the declared Fortran format;
 * remaining trailing columns are ignored. Every skipped line is recorded in
 * `problems` with its 1-based line number; `strict` turns the first problem
 * into a thrown Error of the form `line N: expected …, found …`.
 */
export function parseFullProfInt(text: string, opts: FullProfIntParseOptions = {}): FullProfIntParse {
  const lines = text.split(/\r?\n/);
  const title = (lines[0] ?? "").trim();
  const problems: FullProfIntProblem[] = [];
  const problem = (line: number, expected: string, found: string): void => {
    if (opts.strict) throw new Error(`FullProf .int: line ${line}: expected ${expected}, found ${found || "(empty)"}`);
    problems.push({ line, expected, found });
  };

  // Locate the Fortran format line and the wavelength line just after it.
  let fmtIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    if (FORMAT_RE.test(lines[i]!) && /[if]\d/i.test(lines[i]!)) { fmtIdx = i; break; }
  }
  if (fmtIdx < 0) throw new Error("FullProf .int: line 2: expected a Fortran format line like (3i4,2f8.2,i4), found none in the first 8 lines");
  const format = lines[fmtIdx]!.trim();
  const fields = parseFortranFields(format);
  const nInt = leadingIntCount(fields);
  const hasK = nInt >= 4; // h k l nv … — the satellite variant declares 4 leading ints

  // Does a line slice into a valid integer-hkl reflection row? Used to tell the
  // structural header line (line 3) apart from data when a file omits it.
  const isReflectionRow = (line: string): boolean => {
    const s = sliceByFields(line, fields);
    return Number.isInteger(s[0]) && Number.isInteger(s[1]) && Number.isInteger(s[2]) && s[hasK ? 4 : 3] != null;
  };

  // Wavelength line: R_lambda Itypdata Ipow (free format). Structurally line 3 —
  // consume it unless it parses as a reflection (a file that omits it). Accept
  // R_lambda = 0, which a TOF single-crystal file legitimately writes; a zero
  // wavelength is not a usable λ, so it is recorded as itypdata/ipow only and
  // `wavelength` stays undefined (the dataset's radiation carries the TOF flag).
  let wavelength: number | undefined;
  let itypdata: number | undefined;
  let ipow: number | undefined;
  let cursor = fmtIdx + 1;
  // Blank lines and `!` comments before it are passed over, as free-format reading passes blank ones.
  while (cursor < lines.length && isBlank(lines[cursor]!)) cursor++;
  const waveLine = lines[cursor];
  // It is free format, so it is told from a reflection by its numbers, not its columns: it has three at most, a reflection five or more.
  // Read in the columns of a row, "  1.5000  1  0" would be (1, 5000, 1).
  if (waveLine !== undefined && (freeFields(waveLine).length <= 3 || !isReflectionRow(waveLine))) {
    const read = freeFormat(waveLine, cursor + 1, 3);
    const [w, type, pow] = read;
    if (w === undefined || !Number.isFinite(w) || w < 0 || w >= 100) {
      throw new Error(`FullProf .int: line ${cursor + 1}: expected the wavelength, Itypdata (0: F², 1: F) and Ipow, as in "1.5000 0 0", found "${waveLine.trim()}". Whether the file lists F² or F cannot be read from it.`);
    }
    if (w > 0) wavelength = w;
    itypdata = type;
    ipow = pow;
    cursor++;
  }
  refuseFlags(cursor, itypdata, ipow);

  // Propagation-vector block (k variant): a count line, then one `nv k1 k2 k3`
  // line per vector. Free-format read: tolerant of both the left-justified
  // real-file layout and a column-shifted count.
  let kVectors: Vec3[] | undefined;
  if (hasK) {
    const structure = (expected: string): never => { throw new Error(`FullProf .int: line ${cursor + 1}: expected ${expected}, found ${(lines[cursor] ?? "").trim() || "(empty)"}`); };
    while (cursor < lines.length && isBlank(lines[cursor]!)) cursor++;
    const count = freeFormat(lines[cursor] ?? "", cursor + 1);
    const nk = count[0]!;
    if (count.length !== 1 || !Number.isInteger(nk) || nk < 1 || nk > MAX_K_VECTORS) structure(`the propagation-vector count (an integer 1–${MAX_K_VECTORS}; the format declares an nv column)`);
    cursor++;
    // Each vector by the number its line gives it, which the rows name: the lines can stand in any order.
    const byNumber = new Map<number, Vec3>();
    for (let v = 0; v < nk; v++) {
      while (cursor < lines.length && isBlank(lines[cursor]!)) cursor++;
      const [nv, ...k] = freeFormat(lines[cursor] ?? "", cursor + 1);
      // A reflection row has more numbers: the list is a line short.
      if (nv === undefined || k.length !== 3 || !k.every(Number.isFinite)) structure(`propagation vector ${v + 1} of ${nk} as "nv k1 k2 k3"`);
      if (!Number.isInteger(nv) || nv! < 1 || nv! > nk || byNumber.has(nv!)) structure(`propagation vector ${v + 1} of ${nk} with a number of its own from 1 to ${nk}`);
      // `+ 0` normalizes the writer's -0 artifact to +0 (as sliceByFields does).
      byNumber.set(nv!, [k[0]! + 0, k[1]! + 0, k[2]! + 0]);
      cursor++;
    }
    kVectors = [...byNumber].sort(([a], [b]) => a - b).map(([, k]) => k);
    // A list longer than its count: its next vector, four numbers where a reflection has six or more, would be read as a row and dropped.
    while (cursor < lines.length && isBlank(lines[cursor]!)) cursor++;
    if (cursor < lines.length && freeFields(lines[cursor]!).length === 4) structure(`a reflection after the ${nk} propagation vector${nk === 1 ? "" : "s"} the count gives; this looks like one more: give the count of the whole list`);
  }

  const reflections: FullProfIntReflection[] = [];
  let skipped = 0;
  let forwardBeamSkipped = 0;
  let negative = 0;
  const domains = new Set<number>();
  for (let i = cursor; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === "" || line.trim().startsWith("!")) continue;
    const v = sliceByFields(line, fields);
    const h = v[0]; const k = v[1]; const l = v[2];
    const base = hasK ? 4 : 3;
    const kIndex = hasK ? v[3] : undefined;
    const iObs = v[base]; const sigma = v[base + 1]; const code = v[base + 2];
    if (h == null || k == null || l == null || !Number.isInteger(h) || !Number.isInteger(k) || !Number.isInteger(l)) {
      skipped++;
      problem(i + 1, `integer h k l in the first ${hasK ? 4 : 3} fields of ${format}`, line.trimEnd());
      continue;
    }
    if (hasK && (kIndex == null || !Number.isInteger(kIndex) || kIndex < 1 || (kVectors !== undefined && kIndex > kVectors.length))) {
      skipped++;
      problem(i + 1, `a 1-based k index (nv ≤ ${kVectors?.length ?? "Nk"}) in field 4`, line.trimEnd());
      continue;
    }
    // The forward beam. A plain-format `0 0 0` row — or a k-variant row whose
    // propagation vector is zero — is not a Bragg reflection: refining it fits
    // k·|F(000)|² to a meaningless intensity (at unit weight when σ = 0, which
    // then wrecks the scale), and the σ-outlier filter can never reject a row
    // that has no σ. Opt-in (see `skipForwardBeam`): in a fundamental-indexed
    // magnetic file this row is the satellite at k. Recorded, never strict.
    if (opts.skipForwardBeam && h === 0 && k === 0 && l === 0) {
      const kv = hasK && kIndex != null ? kVectors?.[kIndex - 1] : undefined;
      if (!hasK || (kv !== undefined && kv.every((c) => c === 0))) {
        skipped++;
        forwardBeamSkipped++;
        problems.push({ line: i + 1, expected: "a Bragg reflection (0 0 0 is the forward beam — row skipped)", found: line.trimEnd() });
        continue;
      }
    }
    if (iObs == null) {
      skipped++;
      problem(i + 1, "a numeric intensity after the indices", line.trimEnd());
      continue;
    }
    // One of the reflections that overlap in the next positive observation.
    if (ipow === 1 && iObs < 0) {
      throw new Error(`FullProf .int: line ${i + 1}: ${h} ${k} ${l} has ${iObs} in twinned data (Ipow = 1): it overlaps with the next reflection of positive intensity, which is the sum of both. MATERIA reads each row as one reflection. Load data of one twin domain, or detwinned, and describe the twin with TWIN/BASF.`);
    }
    if (ipow === 1 && code != null) domains.add(code);
    if (itypdata === 1) refusePhaseSign(`FullProf .int: line ${i + 1}`, { h, k, l }, iObs, sigma ?? 0);
    const f2 = itypdata === 1 ? squaredF(iObs, sigma ?? 0) : null;
    if (f2 && iObs < 0) negative++;
    reflections.push({
      h, k, l,
      iObs: f2 ? f2.fSq : iObs,
      ...(sigma != null && sigma > 0 ? { sigma: f2 ? f2.sigma : sigma } : {}),
      ...(hasK && kIndex != null ? { kIndex } : {}),
      ...(code != null && Number.isInteger(code) ? { code } : {}),
    });
  }

  if (domains.size > 1) {
    throw new Error(`FullProf .int: the file holds twinned data (Ipow = 1) with ${domains.size} codes (${[...domains].sort((x, y) => x - y).slice(0, 6).join(", ")}) in its last column, which number the domains or their scales. MATERIA reads data of one crystal: load one domain's reflections, or detwinned data, and describe the twin with TWIN/BASF.`);
  }

  return {
    reflections,
    ...(kVectors !== undefined && kVectors.length > 0 ? { kVectors } : {}),
    ...(wavelength !== undefined ? { wavelength } : {}),
    ...(itypdata !== undefined ? { itypdata } : {}),
    ...(ipow !== undefined ? { ipow } : {}),
    ...(itypdata === 1 ? { fromF: squaredFromOf("FullProf .int", negative, reflections.length) } : {}),
    format,
    title,
    skipped,
    forwardBeamSkipped,
    problems,
  };
}
