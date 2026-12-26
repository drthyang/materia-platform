/**
 * SHELX reflection-file parser: **HKLF 4** intensity data and **FCF** (CIF
 * reflection loops), the two formats single-crystal refinements are exchanged
 * in. Produces `Reflection2` (I = F², σ, optional batch) for the merge/refine
 * path.
 *
 * HKLF 4 is a fixed-column format — `3I4, 2F8.2, I4` = h,k,l, F², σ(F²), batch —
 * NOT free whitespace: a batch number can butt against σ with no space, and a
 * blank field is a real zero. Reading it by whitespace is not a lax variant of
 * this, it is a DIFFERENT parse: an intensity of 10000.00 or more fills its
 * F8.2 field and butts against `l`, so `   1   2   310000.00  100.00   1`
 * splits as l = 310000 and I = 100 — the σ column silently becomes the
 * intensity. We read by column, and fall back to whitespace splitting only for
 * rows that clearly are not fixed-width (e.g. hand-edited exports), so both the
 * canonical file and lax variants load.
 *
 * The `0 0 0` row. "The data are terminated by a record with h, k and l all
 * zero" (SHELXL's help on HKLF): one with no intensity, or with nothing after
 * its indices, ends the data, and what follows is not read. A
 * `0 0 0` row that CARRIES an intensity is the forward beam in a nuclear file
 * (not a Bragg reflection) but the satellite at k itself in a
 * fundamental-indexed magnetic file — so dropping it is opt-in
 * (`skipForwardBeam`), the same contract `parsers/hkl.ts` offers.
 *
 * The batch number. SHELXL multiplies Fc² of batch BN > 1 by the (BN−1)th BASF
 * coefficient; "if BN is zero or absent, it is reset to one", and batch 1 has
 * the overall scale alone (SHELXL's help on HKLF and BASF). So in a file with
 * batches every reflection has a number, 1 among them; in a file whose every
 * row is batch 1 none does, and there is nothing to scale.
 *
 * References: G. M. Sheldrick, "A short history of SHELX", Acta Cryst. A64
 * (2008) 112; SHELX-2018 manual, HKLF instruction and .fcf LIST 4.
 */

import { refusePhaseSign, squaredF, squaredFromOf, type SquaredFrom } from "@/core/diffraction/squaredF";
import type { Reflection2 } from "@/core/diffraction/merge";
import { cifReflectionBlocks, parseCifNumber } from "@/parsers/cif";
import { isSatelliteIndex } from "@/core/diffraction/satellites";

export interface ShelxParseOptions {
  /** Drop `0 0 0` rows that carry an intensity (the forward beam). Default false. */
  readonly skipForwardBeam?: boolean;
  /** The HKLF code the structure's instructions give: anything but 4 is refused. */
  readonly hklf?: number;
}

/**
 * Why an HKLF 5 file is refused. Its columns 29–32 hold the twin component
 * each row belongs to (negative for every component of an overlapped
 * reflection but the last), not a scale batch: read as HKLF 4 they became
 * batches and the overlaps independent reflections.
 */
export function hklf5Refusal(n: number, why: string): string {
  if (n !== 5) return `This is HKLF ${n} data (${why}). MATERIA reads HKLF 4 only (F² and σ(F²)); load the HKLF 4 file from your integration.`;
  return `This is HKLF 5 data (${why}). MATERIA reads HKLF 4 only: in HKLF 5 the column after σ is the twin component, not a batch, and reading it as HKLF 4 would treat overlapped reflections as separate ones. Load the HKLF 4 file from your integration (one twin domain, or detwinned) and describe the twin with TWIN/BASF.`;
}

/**
 * Why a file with a negative number after σ is refused. HKLF 5 marks every
 * component of an overlapped reflection but the last so; an HKLF 4 file can
 * mark the reflections kept for R_free so.
 */
function negativeBatchRefusal(r: { readonly h: number; readonly k: number; readonly l: number; readonly batch: number }): string {
  return `The number after σ is negative in this file (${r.h} ${r.k} ${r.l} has ${r.batch}), and MATERIA reads no such file. In HKLF 5 data it is one twin component of an overlapped reflection: load the HKLF 4 file from your integration (one twin domain, or detwinned) and describe the twin with TWIN/BASF. In HKLF 4 data it can mark a reflection set aside for R_free: take the minus signs out to fit every reflection.`;
}

/** A record of zeros alone, too short to hold a reflection: the end of the data. */
const endsData = (line: string): boolean => /^(0+(\.0*)?\s+){2,}0+(\.0*)?$/.test(line);

export interface ShelxHklParse {
  readonly reflections: Reflection2[];
  /** True when at least one row carried a batch number ≠ 1 (multi-scan data): every reflection then has its number, batch 1's too. */
  readonly hasBatches: boolean;
  /** Rows skipped as unparseable (diagnostic; 0 for a clean file). */
  readonly skipped: number;
  /** `0 0 0` rows dropped by `skipForwardBeam` (the all-zero terminator is not counted). */
  readonly forwardBeamSkipped: number;
  /** A loop of F, squared on reading: how many were negative. */
  readonly fromF?: SquaredFrom;
  readonly listing?: boolean;
  readonly named?: CifRadiation;
}

/** `kinds`: the CIF names more than one probe, so none is chosen. `tube`: with no wavelength, the element of the one tube whose Kα line it names. */
type CifRadiation = { kind?: "xray" | "neutron"; kinds?: readonly Probe[]; wavelength?: number; name?: string; tube?: string };
type ReflectionBlock = ReturnType<typeof cifReflectionBlocks>[number];

const hasReflectionLoop = (b: ReflectionBlock) => b.loops.some((l) => l.headers.some((h) => /^_refln[_.]index_h$/.test(h)));
const hasMeasurement = (b: ReflectionBlock) => b.items.has("_shelx_hkl_file") || hasReflectionLoop(b);

/** Prefer a reflection loop, ignoring listings quoted in text fields. */
export function parseCifReflections(text: string, opts: ShelxParseOptions, readings: string[]):
  (ShelxHklParse & { format: "fcf" | "shelx-cif" }) | null {
  if (!/_refln[_.]index_h\b|_shelx_hkl_file\b/i.test(text)) return null;
  const blocks = cifReflectionBlocks(text);
  if (blocks.some(hasReflectionLoop)) return { ...parseFcf(blocks, opts, readings), format: "fcf" };
  const block = blocks.find(hasMeasurement);
  if (!block) return null;
  const hklf = Number(block.items.get("_shelx_res_file")?.match(/^HKLF[ \t]+(-?\d+)/im)?.[1] ?? 4);
  if (hklf !== 4) throw new Error(hklf5Refusal(hklf, `the CIF's _shelx_res_file says HKLF ${hklf}`));
  const named = cifRadiation(blocks, readings, block);
  return { ...parseShelxHkl(block.items.get("_shelx_hkl_file")!, opts), format: "shelx-cif", ...(named ? { named } : {}) };
}

/** The measurement's own block first. What it does not name comes from the blocks without a measurement that do not contradict it: the wavelength and the probe each on their own. */
export function cifRadiation(source: string | ReflectionBlock[], readings?: string[], measurement?: ReflectionBlock): CifRadiation | null {
  const blocks = typeof source === "string" ? cifReflectionBlocks(source) : source;
  const ownBlock = measurement ?? blocks.find(hasMeasurement);
  const own = { wavelength: ownBlock && wavelengthOf([ownBlock], readings), ...(ownBlock ? probeOf(ownBlock) : {}) };
  const lenders = own.wavelength !== undefined && own.kinds?.length ? [] : blocks.filter((b) => !hasMeasurement(b))
    .filter((b) => own.wavelength === undefined || agrees(b, own.wavelength))
    .map((block) => ({ block, ...probeOf(block) }))
    .filter((b) => !own.kinds?.length || !b.kinds.length || b.kinds.some((k) => own.kinds!.includes(k)));
  const wavelength = own.wavelength ?? wavelengthOf(lenders.map((b) => b.block), readings);
  const kinds = own.kinds?.length ? own.kinds : [...new Set(lenders.flatMap((b) => b.kinds))];
  const { name, tube } = own.name ? own : lenders.find((b) => b.name && b.kinds.some((k) => k === kinds[0])) ?? {};
  if (kinds.length === 1 && kinds[0] === "electron") throw new Error("The CIF names electron radiation. MATERIA supports only X-rays and neutrons.");
  if (wavelength === undefined && !kinds.length) return null;
  return {
    ...(kinds.length > 1 ? { kinds } : kinds[0] ? { kind: kinds[0] as "xray" | "neutron", ...(name ? { name } : {}), ...(tube && wavelength === undefined ? { tube } : {}) } : {}),
    ...(wavelength !== undefined ? { wavelength } : {}),
  };
}

/** Whether a block names this wavelength or none; one that cannot be read lends nothing. */
function agrees(block: ReflectionBlock, wavelength: number): boolean {
  try {
    return [undefined, wavelength].includes(wavelengthOf([block]));
  } catch {
    return false;
  }
}

/** What the items and loop columns of these tags hold, `?` and `.` left out. */
function valuesOf(blocks: ReflectionBlock[], ...tags: string[]): string[] {
  const raw: string[] = [];
  for (const block of blocks) {
    for (const [key, value] of block.repeated ?? []) if (tags.includes(key)) raw.push(value);
    for (const key of tags) if (block.items.has(key)) raw.push(block.items.get(key)!);
    for (const loop of block.loops) {
      for (const [col, h] of loop.headers.entries()) {
        if (!tags.includes(h)) continue;
        if (loop.malformed) throw new Error(loop.malformed);
        for (const row of loop.rows) raw.push(row[col]!);
      }
    }
  }
  return raw.map((v) => v.trim()).filter((v) => v && v !== "?" && v !== ".");
}

function wavelengthOf(blocks: ReflectionBlock[], readings?: string[]): number | undefined {
  const tag = "_diffrn_radiation_wavelength";
  const wavelengths = new Map<number, string>();
  for (const raw of new Set(valuesOf(blocks, tag, tag + ".value", tag + ".wavelength"))) {
    const wavelength = parseCifNumber(raw, tag, readings);
    if (wavelength <= 0) throw new Error(`${tag} "${raw}" must be positive`);
    if (!wavelengths.has(wavelength)) wavelengths.set(wavelength, raw);
  }
  if (wavelengths.size > 1) throw new Error(`${tag} has different wavelengths ${[...wavelengths.values()].join(", ")}`);
  return [...wavelengths.keys()][0];
}

type Probe = "xray" | "neutron" | "electron";
const TUBE = "(Ag|Al|Au|Co|Cr|Cu|Fe|Ga|In|Mg|Mn|Mo|Ni|Pd|Pt|Rh|Ta|Ti|W|Zn)";
const LINE_END = "(?![a-z])";
/** An element alone names an X-ray tube; inside other words ("Cu (111) monochromator") it needs its K line. "in K" is a temperature. */
const X_RAYS = new RegExp([
  String.raw`x[-\s–]?ray|gamma|synchr?otr?on|storage ring|undulator|wiggler|bending magnet|rotating anode|sealed tube|\bX?FEL\b|free[-\s]*electron`,
  String.raw`\b${TUBE}[-\s_]*K[-_\s]?(\(?\\*(a|b|alpha|beta)|[αβLMN])${LINE_END}`,
  String.raw`\b(?!in[-\s_])${TUBE}[-\s_]*K${LINE_END}`,
  String.raw`K[-_\s]?(\\+[ab](?![a-z])|[αβ])`,
  `^${TUBE}([-\\s]*(radiation|anode|target|tube))?$`,
].join("|"), "i");

/** The tube whose Kα line (or K line, unsaid which) a type names. */
const K_ALPHA = new RegExp([
  String.raw`\b${TUBE}[-\s_]*K[-_\s]?(\(?\\*(a|alpha)|α|L)${LINE_END}`,
  String.raw`\b(?!in[-\s_])${TUBE}[-\s_]*K${LINE_END}(?![-_\s]?(\(?\\*(b|beta)${LINE_END}|β|[MN]${LINE_END}))`,
  `^${TUBE}([-\\s]*(radiation|anode|target|tube))?$`,
].join("|"), "i");
function tubeOf(value: string): string | undefined {
  const found = K_ALPHA.exec(value)?.slice(1).find((g) => g && new RegExp(`^${TUBE}$`, "i").test(g));
  return found && found[0]!.toUpperCase() + found.slice(1).toLowerCase();
}

/** A free-electron laser gives X-rays, a proton ring none. A type that says none of the three ("spallation source") names no probe. */
function kindOf(value: string): Probe | undefined {
  if (/neutron/i.test(value)) return "neutron";
  if (/electron/i.test(value.replace(/free[-\s]*electron|electron[-\s]+(synchr?otr?on|storage ring)/gi, ""))) return "electron";
  return X_RAYS.test(value.replace(/proton[-\s]*(synchr?otr?on|storage ring)/gi, "")) ? "xray" : undefined;
}

/** The probes a block names. A type beside a probe item only gives the name, except that a type of electrons or neutrons counts. */
function probeOf(block: ReflectionBlock): { kinds: Probe[]; name?: string; tube?: string } {
  const kindsOf = (values: string[]): Probe[] => [...new Set(values.map(kindOf).filter((k) => k !== undefined))];
  const types = valuesOf([block], "_diffrn_radiation_type", "_diffrn_radiation.type");
  const probes = kindsOf(valuesOf([block], "_diffrn_radiation_probe", "_diffrn_radiation.probe", "_diffrn_radiation.pdbx_scattering_type"));
  const byType = kindsOf(types);
  const strict = byType.filter((k) => k !== "xray");
  if (probes.length === 1 && strict.length === 1 && probes[0] !== "xray" && probes[0] !== strict[0]) {
    return { kinds: ["neutron", "electron"] };
  }
  const kinds = !probes.length ? byType : probes.length === 1 && strict.length === 1 ? strict : probes;
  const tubes = new Set(types.map(tubeOf));
  const tube = tubes.size === 1 ? [...tubes][0] : undefined;
  return { kinds, ...(types[0] ? { name: types[0].replace(/\\a/g, "α") } : {}), ...(tube ? { tube } : {}) };
}

function fixedField(line: string, start: number, width: number): number | null {
  const raw = line.slice(start, start + width).trim();
  if (raw === "") return 0; // a blank fixed field is a real zero (esp. batch)
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

/** Parse one HKLF-4 data line; null when it is not a reflection row. */
function parseHklfLine(line: string): (Reflection2 & { batch: number }) | null {
  // Prefer fixed columns (3I4, 2F8, I4). Guard: the first 12 cols must hold
  // three integers.
  const h = fixedField(line, 0, 4);
  const k = fixedField(line, 4, 4);
  const l = fixedField(line, 8, 4);
  const fixedOk =
    h !== null && k !== null && l !== null &&
    Number.isInteger(h) && Number.isInteger(k) && Number.isInteger(l) &&
    line.length >= 28;
  if (fixedOk) {
    const intensity = fixedField(line, 12, 8);
    const sigma = fixedField(line, 20, 8);
    if (intensity !== null && sigma !== null) {
      const batch = fixedField(line, 28, 4) ?? 1;
      return { h, k, l, intensity, sigma, batch: batch === 0 ? 1 : batch };
    }
  }
  // Free-format fallback: h k l I σ [batch].
  const parts = line.trim().split(/\s+/).map(Number);
  if (parts.length >= 5 && parts.slice(0, 3).every((v) => Number.isInteger(v)) && parts.slice(0, 5).every((v) => Number.isFinite(v))) {
    const [fh, fk, fl, fi, fs] = parts as [number, number, number, number, number];
    const batch = parts.length >= 6 && Number.isFinite(parts[5]!) ? parts[5]! : 1;
    return { h: fh, k: fk, l: fl, intensity: fi, sigma: fs, batch: batch === 0 ? 1 : batch };
  }
  return null;
}

/** Parse SHELX HKLF-4 intensity data. Stops at the `0 0 0` terminator line. */
export function parseShelxHkl(text: string, opts: ShelxParseOptions = {}): ShelxHklParse {
  if (opts.hklf !== undefined && opts.hklf !== 4) throw new Error(hklf5Refusal(opts.hklf, `the structure's instructions say HKLF ${opts.hklf}`));
  const reflections: Reflection2[] = [];
  let hasBatches = false;
  let skipped = 0;
  let forwardBeamSkipped = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
    if (endsData(trimmed)) break;
    const row = parseHklfLine(rawLine);
    if (!row) { skipped++; continue; }
    if (row.h === 0 && row.k === 0 && row.l === 0) {
      // End-of-data terminator: all zero, no σ — nothing after it is data.
      if (row.intensity === 0 && row.sigma <= 0) break;
      if (opts.skipForwardBeam) { forwardBeamSkipped++; continue; }
    }
    if (row.batch < 0) throw new Error(negativeBatchRefusal(row));
    if (row.batch !== 1) hasBatches = true;
    reflections.push({ h: row.h, k: row.k, l: row.l, intensity: row.intensity, sigma: row.sigma, batch: row.batch });
  }
  // Without batch 1's own number, batch 2 of a file with both was the first one there, and had no scale.
  return { reflections: hasBatches ? reflections : reflections.map(({ batch: _one, ...r }) => r), hasBatches, skipped, forwardBeamSkipped };
}

/**
 * Parse a SHELX/CIF **.fcf** reflection loop (LIST 4/6): a `loop_` with
 * `_refln_index_h/k/l` and `_refln_F_squared_meas` + `_..._sigma` (or
 * `_refln_F_meas`, squared on read, a negative F as −F²: squaredF.ts), σ also as `_…_meas_su`. Column order is
 * taken from the loop header, so exports with reordered columns still load; the
 * rows from the values, as CIF has them, wherever the lines end.
 */
export function parseFcf(source: string | ReflectionBlock[], opts: ShelxParseOptions = {}, readings?: string[]): ShelxHklParse {
  let skipped = 0;
  let forwardBeamSkipped = 0;

  // The first loop with the reflection's indices and a measured value.
  const blocks = typeof source === "string" ? cifReflectionBlocks(source) : source;
  for (const block of blocks) for (const loop of block.loops) {
    // The dictionary's newer spelling is _refln.F_meas.
    const tags = loop.headers.map((h) => h.replace(".", "_"));
    const col = (...names: string[]): number => tags.findIndex((t) => names.includes(t));
    const hi = col("_refln_index_h");
    const ki = col("_refln_index_k");
    const li = col("_refln_index_l");
    if (hi < 0 || ki < 0 || li < 0) continue;
    const fSqMeas = col("_refln_f_squared_meas");
    const squared = fSqMeas >= 0;
    const iCol = squared ? fSqMeas : col("_refln_f_meas");
    const sCol = squared ? col("_refln_f_squared_sigma", "_refln_f_squared_meas_su") : col("_refln_f_sigma", "_refln_f_meas_su");
    if (iCol < 0) continue;
    if (loop.malformed) throw new Error(loop.malformed);
    const reflections: Reflection2[] = [];
    let negative = 0;
    loop.rows.forEach((row, r) => {
      const h = Number(row[hi]);
      const k = Number(row[ki]);
      const l = Number(row[li]);
      const rawI = Number(row[iCol]);
      const rawS = sCol >= 0 ? Number(row[sCol]) : 0;
      if (![h, k, l, rawI].every(Number.isFinite)) { skipped++; return; }
      // The loop is one stream of values, so a column missing in every row shifts them when the count still divides: the indices show it,
      // unless they land on whole numbers. Whole is what the page takes for whole (satellites.ts): 0.9999 of a rounded cell transformation is 1.
      if (isSatelliteIndex(h, k, l)) throw new Error(`.fcf: line ${loop.lines[r]!}: the indices ${h} ${k} ${l} are not whole numbers. Either a column is missing (the loop's tags do not match its values), or these are satellites: load satellites as a plain h k l list or as a FullProf .int file; a CIF loop of satellites is not read.`);
      // A CIF loop has no terminator row, so every `0 0 0` here is a forward
      // beam (nuclear) or the satellite at k (fundamental-indexed magnetic).
      if (h === 0 && k === 0 && l === 0 && opts.skipForwardBeam) { forwardBeamSkipped++; return; }
      // A loop of F and σ(F) is converted to F², as a FullProf file of F is.
      const s = Number.isFinite(rawS) ? rawS : 0;
      if (!squared) {
        refusePhaseSign(`.fcf: line ${loop.lines[r]!}`, { h, k, l }, rawI, s);
        if (rawI < 0) negative++;
      }
      const { fSq: intensity, sigma } = squared ? { fSq: rawI, sigma: s } : squaredF(rawI, s);
      reflections.push({ h, k, l, intensity, sigma });
    });
    if (reflections.length) {
      const named = cifRadiation(blocks, readings, block);
      const listing = col("_refln_f_calc", "_refln_f_squared_calc") >= 0;
      return {
        reflections, hasBatches: false, skipped, forwardBeamSkipped, listing,
        ...(named ? { named } : {}),
        ...(squared ? {} : { fromF: squaredFromOf(".fcf", negative, reflections.length) }),
      };
    }
  }
  return { reflections: [], hasBatches: false, skipped, forwardBeamSkipped };
}
