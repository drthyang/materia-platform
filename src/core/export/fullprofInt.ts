/**
 * The FullProf **single-crystal integrated-intensity** format (`.int`,
 * `ABS(Irf) = 4`): its reflection type, its Fortran-format field machinery, and
 * the **writer**. Pure string/number producers — no DOM, no parser layer.
 *
 * The matching reader lives in [`src/parsers/fullprofInt.ts`](../../parsers/fullprofInt.ts)
 * and imports the field machinery from here, which is the allowed direction:
 * `src/parsers` may depend on `src/core`, never the reverse (ARCHITECTURE.md
 * "the golden rule"). Reader and writer therefore slice and emit through the
 * SAME declared-format expansion, which is what makes parse → write byte-stable
 * on files this writer produced.
 *
 * Layout (FullProf manual, "CODFILn.hkl, CODFIL.int or HKLn.hkl" section;
 * verified against real HB-3A files, 2026-07):
 *
 *   line 1 : free-text title
 *   line 2 : Fortran format for the reflection rows, e.g. `(3i4,2f8.2,i4,3f8.4)`
 *   line 3 : R_lambda  Itypdata  Ipow      (free format)
 *            Itypdata: 0 = F²/σ(F²) input, 1 = F/σ(F); Ipow: 0 = single crystal,
 *            1 = twinned, 2 = powder integrated-intensity clusters. The writer
 *            writes F² (Itypdata 0) always.
 *   [k-variant only]
 *     next : Nk — the number of propagation vectors (free format)
 *     next : Nk lines `nv k1 k2 k3` (ordinal + components, free format)
 *   data   : one reflection per line, fixed-width per the declared format:
 *            h k l [nv] Gobs σ(Gobs) [cod] [trailing coefficients]
 *
 * The satellite convention is **addition**: a row with k index `nv` is the
 * reflection H + k_nv, and k = (0, 0, 0) is a vector of the list like another
 * when fundamental reflections are there too. The k variant is signalled by four leading integer
 * fields (`4i…`) in the declared format; three mean a plain nuclear file.
 *
 * PENDING EXTERNAL VALIDATION: no golden currently exercises the k-vector
 * header against FullProf itself — the k path follows the manual + a real
 * HB-3A magnetic file (MnWO4, `(4i5,2f8.2,i4,3f8.2)`); cross-check an exported
 * file in FullProf before trusting it for publication (IMPROVEMENT_PLAN Phase 3).
 */

import { batchesText, type SingleCrystalDataset, type SingleCrystalReflection } from "@/core/diffraction/types";
import type { Vec3 } from "@/core/math/types";

/** A `.int` reflection row; satellites carry their 1-based k-list ordinal. */
export interface FullProfIntReflection extends SingleCrystalReflection {
  /** 1-based index into `kVectors`: this row is the satellite H + k[kIndex−1]. */
  readonly kIndex?: number;
  /** Scale-factor / domain code column (`cod`), when the format declares it. */
  readonly code?: number;
}

/** One field of a Fortran format: column width, type, and (f/e/g) decimals. */
export interface FullProfIntField {
  readonly width: number;
  readonly kind: "i" | "f" | "e" | "g" | "a" | "x";
  readonly decimals?: number;
}

/**
 * Expand a Fortran format like `(3i4,2f8.2,i4,6f8.0)` into a flat field list
 * with column widths (and decimals, kept for re-emission). `nX` (blank) fields
 * are kept as skips so column offsets stay aligned. Descriptors other than
 * i/f/e/g/a/x are ignored.
 */
export function parseFortranFields(format: string): FullProfIntField[] {
  const inner = format.trim().replace(/^\(/, "").replace(/\)\s*$/, "");
  const fields: FullProfIntField[] = [];
  for (const rawTok of inner.split(",")) {
    const tok = rawTok.trim();
    // repeat? type-letter width [.decimals]
    const m = tok.match(/^(\d*)\s*([ifegax])\s*(\d+)?(?:\.(\d+))?/i);
    if (!m) continue;
    const repeat = m[1] ? parseInt(m[1], 10) : 1;
    const kind = m[2]!.toLowerCase() as FullProfIntField["kind"];
    const width = m[3] ? parseInt(m[3], 10) : kind === "x" ? repeat : 0;
    const decimals = m[4] !== undefined ? parseInt(m[4], 10) : undefined;
    if (kind === "x") { fields.push({ width: repeat, kind: "x" }); continue; }
    for (let r = 0; r < repeat; r++) fields.push({ width, kind, ...(decimals !== undefined ? { decimals } : {}) });
  }
  return fields;
}

/** Count the leading consecutive integer fields (h k l [nv]) of a format. */
export function leadingIntCount(fields: readonly FullProfIntField[]): number {
  let n = 0;
  for (const f of fields) {
    if (f.kind === "x") continue;
    if (f.kind !== "i") break;
    n++;
  }
  return n;
}

export interface FullProfIntWriteOptions {
  readonly title?: string;
  /** Wavelength (Å) for the R_lambda line. */
  readonly wavelength: number;
  /** Ipow flag (0 single crystal / 1 twinned / 2 powder clusters). Default 0. */
  readonly ipow?: number;
  /**
   * Fortran format for the rows. Default `(3i4,2f8.2,i4)`, or `(4i4,2f8.2,i4)`
   * with propagation vectors (the extra leading integer is the nv column),
   * with wider float columns where f8.2 would not hold the data (`intFormat`).
   * A parsed file's own `format` can be passed back for a stable round-trip.
   */
  readonly format?: string;
  /** Propagation vectors — written as the k-count + `nv k1 k2 k3` block, with
   *  each reflection's `kIndex` in the nv column (satellite = H + k_nv).
   *  Absent, satellites with fractional indices are split into H and k
   *  (`splitSatellites`). */
  readonly kVectors?: readonly Vec3[];
}

/** Fixed-width emit of one value per field; throws when a value cannot fit. */
function emitField(value: number, f: FullProfIntField): string {
  if (f.kind === "i" && !Number.isInteger(value)) throw new Error(`FullProf .int writer: ${value} is not a whole number, and its field is i${f.width}`);
  const s = f.kind === "i" ? String(value + 0) : value.toFixed(f.decimals ?? 2);
  // From 1e21 on, toFixed writes an exponent, which no fixed column holds.
  if (/e/i.test(s)) throw new Error(`FullProf .int writer: value ${value} is too large to write in fixed columns. Scale the data down first.`);
  if (s.length > f.width) {
    throw new Error(`FullProf .int writer: value ${s} does not fit its ${f.kind}${f.width} field — widen the format`);
  }
  return s.padStart(f.width);
}

/** The vectors a `.int` file is read with (parsers/fullprofInt.ts), and so written with, at most. */
export const MAX_K_VECTORS = 24;

/** Indices and k are kept to this many decimals, so that H + k gives the index back. */
const DECIMALS = 10;
const tidy = (x: number): number => Number(x.toFixed(DECIMALS)) + 0;

/** A vector in words: (0.25, 0, -0.25). */
export const vectorText = (k: Vec3): string => `(${k.map((c) => String(tidy(c))).join(", ")})`;

/** The satellite H + k by its real indices. */
export const satelliteAt = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">, k: Vec3): Vec3 => [tidy(r.h + k[0]), tidy(r.k + k[1]), tidy(r.l + k[2])];

const isWhole = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">): boolean => [r.h, r.k, r.l].every((x) => Number.isInteger(tidy(x)));

/** Whether some reflections are satellites: indices that are not whole, or a number in a list of propagation vectors. */
export const hasSatellites = (reflections: readonly FullProfIntReflection[]): boolean => reflections.some((r) => r.kIndex !== undefined || !isWhole(r));

/**
 * Whether a dataset holds satellites: indices that are not whole, or a row numbered for a vector of its list that is not k = 0. A row
 * numbered with no list kept (a project an earlier version saved) was read at H, a nuclear reflection, as a file's k = 0 rows are.
 */
export const datasetHasSatellites = (dataset: Pick<SingleCrystalDataset, "reflections" | "kVectors" | "propagation">): boolean =>
  (dataset.reflections as readonly FullProfIntReflection[]).some((r) => {
    if (!isWhole(r)) return true;
    if (r.kIndex === undefined) return false;
    if (dataset.propagation) return true;
    const k = dataset.kVectors?.[r.kIndex - 1];
    return k !== undefined && k.some((c) => c !== 0);
  });

/**
 * Reflections by their real indices as fundamental + propagation vector, each
 * component of k in (−½, ½]. k and −k are two vectors, and so is k = 0 when
 * whole indices are there too; they are numbered as they first come. Every row
 * is H + k exactly (to 1e-10): an index is never rounded to make it fit.
 */
export function splitSatellites(reflections: readonly FullProfIntReflection[]): { readonly reflections: readonly FullProfIntReflection[]; readonly kVectors: readonly Vec3[] } {
  const kVectors: Vec3[] = [];
  const number = new Map<string, number>();
  const part = (x: number): number => { const f = tidy(x - Math.round(x)); return f <= -0.5 ? tidy(f + 1) : f; };
  const rows = reflections.map((r) => {
    const k: Vec3 = [part(r.h), part(r.k), part(r.l)];
    const key = k.join(",");
    if (!number.has(key)) number.set(key, kVectors.push(k));
    return { ...r, h: Math.round(r.h - k[0]) + 0, k: Math.round(r.k - k[1]) + 0, l: Math.round(r.l - k[2]) + 0, kIndex: number.get(key)! };
  });
  if (kVectors.length > MAX_K_VECTORS) throw new Error(`FullProf .int writer: the indices fall on ${kVectors.length} propagation vectors (${kVectors.slice(0, 3).map(vectorText).join(", ")}, …), and a file is written with ${MAX_K_VECTORS} at most. Satellites of one k have the same fractional parts: give their indices from k, not as measured.`);
  return { reflections: rows, kVectors };
}

/** Refuse, by name, an F² or σ that is no number (NaN, ±Infinity). */
function refuseNotANumber(reflections: readonly FullProfIntReflection[]): void {
  const r = reflections.find((x) => !Number.isFinite(x.iObs) || (x.sigma !== undefined && !Number.isFinite(x.sigma)));
  if (r) throw new Error(`FullProf .int writer: ${[r.h, r.k, r.l].join(" ")} has F² ${r.iObs}${r.sigma !== undefined ? ` and σ ${r.sigma}` : ""}: not a number, which a file cannot hold`);
}

/** The largest |F²| of the reflections. */
const strongest = (reflections: readonly FullProfIntReflection[]): number => reflections.reduce((m, r) => Math.max(m, Math.abs(r.iObs)), 0);

/** Half a unit of the fourth significant figure of x: what a number read back to four figures may be off by. */
const fourFigures = (x: number): number => 0.5 * 10 ** (Math.floor(Math.log10(Math.abs(x))) - 3);

/**
 * Whether a reflection written with this many decimals reads back as given:
 * F² and σ to four significant figures of σ; a row without σ, F² to four of
 * its own (exactly, when it is 0). `_top` is kept for the call sites.
 */
const holds = (r: FullProfIntReflection, decimals: number, _top: number): boolean => {
  const off = (x: number): number => Math.abs(Number(x.toFixed(decimals)) - x) * (1 - 1e-9);
  if (r.sigma !== undefined && r.sigma > 0) {
    const t = fourFigures(r.sigma);
    return off(r.sigma) <= t && off(r.iObs) <= t;
  }
  return r.iObs === 0 || off(r.iObs) <= fourFigures(r.iObs);
};

/** Fixed columns hold a number of this many decimals at most; beyond, the data span more than a file of them can. */
const MAX_DECIMALS = 12;

/** The fewest decimals, from `least` on, that keep every reflection's intensity and σ (`holds`). */
function decimalsFor(reflections: readonly FullProfIntReflection[], least: number): number {
  const top = strongest(reflections);
  for (let d = least; d <= MAX_DECIMALS; d++) if (reflections.every((r) => holds(r, d, top))) return d;
  const lost = reflections.find((r) => !holds(r, MAX_DECIMALS, top))!;
  throw new Error(`FullProf .int writer: ${[lost.h, lost.k, lost.l].join(" ")} has F² ${lost.iObs}${lost.sigma !== undefined ? ` and σ ${lost.sigma}` : ""}, too small to write in columns of ${MAX_DECIMALS} decimals. Scale the data up first.`);
}

/** A format whose float columns are sized to the data: `least` decimals or as many more as the smallest σ needs, and a width for the largest number. */
export function sizedIntFormat(reflections: readonly FullProfIntReflection[], satellites = false): string {
  refuseNotANumber(reflections);
  let max = 0;
  for (const r of reflections) max = Math.max(max, Math.abs(r.iObs), Math.abs(r.sigma ?? 0));
  const decimals = decimalsFor(reflections, max >= 1e5 ? 2 : max >= 100 ? 3 : 5);
  const width = Math.max(10, (Math.floor(max) < 1 ? 1 : Math.floor(Math.log10(Math.floor(max))) + 1) + decimals + 3);
  return `(${satellites ? 4 : 3}i4,2f${width}.${decimals},i4)`;
}

/** The format a file is written in when none is asked for: SHELX's f8.2 columns where they hold every number, else columns sized to the data. */
export function intFormat(reflections: readonly FullProfIntReflection[], satellites = false): string {
  const top = strongest(reflections);
  const fits = reflections.every((r) => holds(r, 2, top) && r.iObs.toFixed(2).length <= 8 && (r.sigma ?? 0).toFixed(2).length <= 8);
  return fits ? `(${satellites ? 4 : 3}i4,2f8.2,i4)` : sizedIntFormat(reflections, satellites);
}

/** What a `.int` file leaves out of a measurement in batches, or null when it has fewer than two. */
export function batchesNotInInt(dataset: Pick<SingleCrystalDataset, "reflections">): string | null {
  const batches = batchesText(dataset);
  return batches && `A FullProf .int file has no batch numbers: ${batches} are written as measured, with nothing to tell them apart or to scale one against the other.`;
}

const indicesOf = (r: Pick<SingleCrystalReflection, "h" | "k" | "l">): string => [r.h, r.k, r.l].map((x) => String(tidy(x))).join(" ");

/** A row without its number in a k list. */
const withoutNumber = ({ kIndex: _n, ...r }: FullProfIntReflection): FullProfIntReflection => r;

/** The numbers of the file's k list the rows carry (`kIndex`), of a project an earlier version saved. */
const numbersOf = (rows: readonly FullProfIntReflection[]): number[] => [...new Set(rows.flatMap((r) => (r.kIndex === undefined ? [] : [r.kIndex])))].sort((a, b) => a - b);

/** That rows carry the numbers of several vectors of a list that is not kept: an earlier version read them all as at the first. Null when they do not. */
export function severalKText(rows: readonly FullProfIntReflection[]): string | null {
  const numbers = numbersOf(rows);
  return numbers.length > 1 ? `its reflections are numbered for ${numbers.length} propagation vectors (${numbers.join(", ")} of their file's list), which this project does not keep: an earlier version read them all at one k. Load the file again` : null;
}

/**
 * The rows and the k list a dataset is written with. A magnetic file's
 * fundamentals (`propagation`) are written about their one k. Reflections at
 * their real indices whose file gave a list (`kVectors`) are written about that
 * list, as it was: each row as H + k of the first vector it is a satellite of.
 * Others are given as they are, and the writer splits their satellites.
 */
export function intRowsOf(dataset: Pick<SingleCrystalDataset, "reflections" | "propagation" | "kVectors">, listFrom: "file" | "caller" = "file"): { readonly reflections: readonly FullProfIntReflection[]; readonly kVectors?: readonly Vec3[] } {
  const rows = dataset.reflections as readonly FullProfIntReflection[];
  const several = severalKText(rows);
  if (several) throw new Error(`FullProf .int writer: ${several}, then write it.`);
  if (dataset.propagation) return { reflections: rows.map((r) => ({ ...r, kIndex: 1 })), kVectors: [dataset.propagation] };
  const list = dataset.kVectors;
  // A project an earlier version saved: its rows carry the number of one vector of a list it did not keep, and were read and fitted at
  // H (whole indices), as nuclear reflections; a file's k = 0 rows are that. Written so, without the number, as that version wrote them.
  if (!list || list.length === 0) return { reflections: rows.map((r) => (r.kIndex !== undefined && isWhole(r) ? withoutNumber(r) : r)) };
  return {
    kVectors: list,
    reflections: rows.map((r) => {
      const nv = list.findIndex((k) => isWhole({ h: r.h - k[0], k: r.k - k[1], l: r.l - k[2] }));
      if (nv < 0) throw new Error(`FullProf .int writer: ${indicesOf(r)} is not H + k for any vector of the list ${listFrom === "file" ? "its file gave" : "given (kVectors)"}, ${list.map(vectorText).join(", ")}`);
      const k = list[nv]!;
      return { ...r, h: Math.round(r.h - k[0]) + 0, k: Math.round(r.k - k[1]) + 0, l: Math.round(r.l - k[2]) + 0, kIndex: nv + 1 };
    }),
  };
}

/**
 * Write a FullProf single-crystal `.int` file (plain or propagation-vector
 * variant). Rows are emitted through the declared Fortran format: h k l [nv]
 * I σ [cod]; declared trailing fields beyond `cod` are left empty (as real
 * DataRed files do), and blank/X descriptors are emitted as spaces so the
 * reader's fixed-width column offsets stay aligned. PENDING EXTERNAL VALIDATION
 * for the k variant (see the module header): cross-check in FullProf itself.
 *
 * No index is rounded: satellites are split into H and k. Intensities and σ are
 * written with enough decimals to read back as given to four significant
 * figures of σ (of F² itself, without σ). What the file cannot hold is refused
 * with its reason.
 */
export function writeFullProfInt(
  given: readonly FullProfIntReflection[],
  opts: FullProfIntWriteOptions,
): string {
  const at = indicesOf;
  refuseNotANumber(given);
  const listed = opts.kVectors !== undefined && opts.kVectors.length > 0;
  if (!listed) {
    const numbered = given.find((r) => r.kIndex !== undefined);
    if (numbered) throw new Error(`FullProf .int writer: ${at(numbered)} is a satellite of propagation vector number ${numbered.kIndex}, and the vectors are not given (kVectors). In the app, load the file it came from again.`);
  }
  const split = !listed && hasSatellites(given);
  const { reflections, kVectors } = split ? splitSatellites(given) : { reflections: given, kVectors: opts.kVectors };
  if (split && opts.format !== undefined && leadingIntCount(parseFortranFields(opts.format)) < 4) {
    throw new Error(`FullProf .int writer: ${at(given.find((r) => !isWhole(r))!)} is a satellite, and the format ${opts.format} has no column for its propagation vector (it needs four leading integers, such as (4i4,2f8.2,i4))`);
  }
  if (listed) {
    for (const r of given) {
      if (!isWhole(r)) throw new Error(`FullProf .int writer: with propagation vectors given, h k l are the fundamental's and whole numbers; ${at(r)} is not`);
      if (r.kIndex === undefined && kVectors!.length > 1) throw new Error(`FullProf .int writer: ${at(r)} does not say which of the ${kVectors!.length} propagation vectors is its own (kIndex)`);
      if (r.kIndex !== undefined && kVectors![r.kIndex - 1] === undefined) throw new Error(`FullProf .int writer: ${at(r)} is of propagation vector number ${r.kIndex}, and ${kVectors!.length} are given`);
    }
  }
  const hasK = kVectors !== undefined && kVectors.length > 0;
  const format = opts.format ?? intFormat(reflections, hasK);
  const fields = parseFortranFields(format); // keep X descriptors for offset-preserving output
  const nInt = leadingIntCount(fields);
  // The nv column is signalled by 4 leading integer fields; keep the format and
  // the kVectors consistent (both directions) so a mismatched call fails loudly
  // instead of silently mis-slicing the intensity into the nv slot.
  if (hasK && nInt < 4) throw new Error(`FullProf .int writer: k vectors given but the format ${format} declares only ${nInt} leading integer fields (need 4 for the nv column)`);
  if (!hasK && nInt >= 4) throw new Error(`FullProf .int writer: the format ${format} declares ${nInt} leading integer fields (an nv column) but no kVectors were given — the reader would expect a propagation-vector block`);

  const lines: string[] = [
    opts.title ?? "Crystal",
    format,
    `${opts.wavelength.toFixed(4)} 0 ${opts.ipow ?? 0}`,
  ];
  if (hasK) {
    lines.push(String(kVectors.length));
    kVectors.forEach((kv, i) => lines.push(`${i + 1} ${kv[0]} ${kv[1]} ${kv[2]}`));
  }

  // The intensity's and σ's columns of a format that was asked for: one too coarse for the data is refused, not filled with zeros.
  const floats = fields.filter((f) => f.kind !== "x").slice(nInt, nInt + 2);
  const decimals = Math.min(...floats.map((f) => (f.kind === "i" ? 0 : f.decimals ?? 2)));
  const top = strongest(reflections);
  for (const r of reflections) {
    if (!holds(r, decimals, top)) throw new Error(`FullProf .int writer: ${at(r)} has F² ${r.iObs}${r.sigma !== undefined ? ` and σ ${r.sigma}` : ""}, which the format ${format} would write as ${r.iObs.toFixed(decimals)}${r.sigma !== undefined ? ` and ${r.sigma.toFixed(decimals)}` : ""}. Give more decimals, or no format to have one sized to the data`);
    const values: number[] = hasK
      ? [r.h, r.k, r.l, r.kIndex ?? 1, r.iObs, r.sigma ?? 0, r.code ?? 1]
      : [r.h, r.k, r.l, r.iObs, r.sigma ?? 0, r.code ?? 1];
    let row = "";
    let vi = 0;
    for (const f of fields) {
      if (f.kind === "x") { row += " ".repeat(f.width); continue; } // preserve blank columns
      if (vi >= values.length) break;
      row += emitField(values[vi]!, f);
      vi++;
    }
    lines.push(row);
  }
  return lines.join("\n") + "\n";
}
