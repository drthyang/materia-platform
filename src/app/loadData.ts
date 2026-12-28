/**
 * Wiring for **real, user-supplied observed data** (as opposed to the bundled
 * synthetic self-consistent demo). Given the text of a powder pattern or an HKL
 * reflection list, produce a dataset plus a set of *starting* refinement
 * parameters whose scale is estimated from the data — so a fit against genuinely
 * external data converges from a sensible point instead of a hardcoded guess.
 *
 * These are pure functions (no React) so they can be unit-tested directly.
 */

import { DISPERSION_LINES } from "@/core/scattering/dispersionData";
import { squaredFromText } from "@/core/diffraction/squaredF";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import type { PowderPattern, Radiation, SingleCrystalDataset, SingleCrystalReflection } from "@/core/diffraction/types";
import { radiationOf, type InstrumentParameters } from "@/core/diffraction/instrument";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import type { PowderParseOptions } from "@/parsers/powderData";
import { powderParameters, singleCrystalParameters } from "@/examples/synthetic";
import { powderCurves } from "@/core/workflow/powder";
import { singleCrystalComparison } from "@/core/workflow/singleCrystal";
import { parseHklRows } from "@/parsers/hkl";
import type { LeftOutRow } from "@/parsers/numberTable";
import { parseCifReflections, parseShelxHkl } from "@/parsers/shelxHkl";
import { parseReflectionList } from "@/parsers/reflectionList";
import { aboutOneK, atSatellites, listedText, parseFullProfInt, looksLikeFullProfInt } from "@/parsers/fullprofInt";
import { looksLikeSnsTofHkl, parseSnsTofHkl } from "@/parsers/snsTofHkl";
import { dSpacing } from "@/core/crystal/unitCell";

/**
 * Optimal linear scale s minimizing Σ wᵢ(obsᵢ − s·calcᵢ)², where `calc` is the
 * model evaluated at unit scale. This is the closed-form least-squares scale and
 * gives a robust starting point regardless of the observed data's absolute
 * counts. Background is not subtracted here (the minimal engine has no refined
 * background), so on data with a large flat background the estimate is biased a
 * little high; the subsequent refinement corrects it.
 */
export function optimalScale(
  obs: readonly number[],
  calcUnit: readonly number[],
  weights?: readonly number[],
): number {
  let num = 0;
  let den = 0;
  const n = Math.min(obs.length, calcUnit.length);
  for (let i = 0; i < n; i++) {
    const w = weights?.[i] ?? 1;
    const c = calcUnit[i]!;
    num += w * obs[i]! * c;
    den += w * c * c;
  }
  return den > 0 && Number.isFinite(num / den) ? num / den : 1;
}

/** Parse options derived from the currently loaded instrument calibration. */
export function powderOptsFromInstrument(
  instrument: InstrumentParameters,
  id: string,
  name: string,
): PowderParseOptions {
  if (instrument.kind === "tof") {
    return { id, name, xUnit: "tof", radiation: { kind: "neutron-tof" } };
  }
  return {
    id,
    name,
    xUnit: "twoTheta",
    radiation: radiationOf(instrument),
    wavelength: instrument.wavelength,
  };
}

/**
 * Starting powder parameters for a loaded pattern: scale estimated from the data
 * and freed, peak width freed, cell held (the user can free it). Nothing here is
 * seeded from a "true" value — the demo's circular self-consistency is gone.
 */
export function startingPowderParams(
  structure: StructureModel,
  pattern: PowderPattern,
  bindings: readonly ParameterBinding[],
): RefinementParameter[] {
  const base = powderParameters(structure, 1); // unit scale for the estimate
  const curves = powderCurves(structure, pattern, base, bindings);
  const s = optimalScale(curves.yObs, curves.yCalc);
  return base.map((p) => {
    if (p.id === "scale") return { ...p, value: s, initialValue: s, fixed: false };
    if (p.id === "width") return { ...p, fixed: false };
    return p;
  });
}

/**
 * Starting single-crystal parameters for a loaded HKL list: scale estimated from
 * the data (unit-scale calc vs observed) and freed.
 */
export function startingSxParams(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
  bindings: readonly ParameterBinding[],
): RefinementParameter[] {
  const base = singleCrystalParameters(1);
  const rows = singleCrystalComparison(structure, dataset, base, bindings);
  const s = optimalScale(rows.map((r) => r.iObs), rows.map((r) => r.iCalc));
  return base.map((p) => (p.id === "scale" ? { ...p, value: s, initialValue: s, fixed: false } : p));
}

export interface LoadedReflections {
  readonly dataset: SingleCrystalDataset;
  /** Reflections whose indices reproduce the file's d-spacing in this phase. */
  readonly kept: number;
  /** Reflections dropped (belong to another phase, e.g. an impurity). */
  readonly dropped: number;
  /** `0 0 0` forward-beam rows skipped (nuclear role only; the all-zero SHELX terminator is not counted). */
  readonly forwardBeamSkipped: number;
  readonly format: "gsas" | "shelx" | "shelx-cif" | "fcf" | "fullprof" | "sns-tof" | "list";
  /** The radiation the file names (a CIF's), when it names one. */
  readonly radiationNamed?: string;
  /** The probe the file names, with or without a wavelength; `cell`: the structure file's CELL gives it, not the file itself. */
  readonly probeNamed?: { readonly kind: "xray" | "neutron"; readonly cell?: true };
  /** The file names a probe but no wavelength: how the one of `remarks` that says so begins, before what was assumed (`dataset.radiation`). */
  readonly noWavelength?: string;
  /** The rows of a plain list that gave no reflection, counted in `dropped` (the other formats give the number alone). */
  readonly leftOut?: readonly LeftOutRow[];
  /** What the reader did with the file that the user has to know: F squared, satellites placed. */
  readonly remarks?: readonly string[];
}

export interface LoadReflectionOptions {
  /** Which file this is. The nuclear set (default) drops a `0 0 0` forward-beam
   *  row; the companion magnetic set keeps it — there it is the satellite at k. */
  readonly role?: "nuclear" | "magnetic";
  /** The X-ray wavelength the structure file gives (a SHELX .ins's CELL), for a reflection file that names no radiation. */
  readonly wavelength?: number;
  /** The HKLF code the structure file gives (a SHELX .ins's HKLF): anything but 4 is refused. */
  readonly hklf?: number;
}

/** True when the text looks like a GSAS-II reflection list (has Fo**2 / header). */
export function isGsasReflectionList(text: string): boolean {
  return /Reflection List|Fo\*\*2|Fc\*\*2/i.test(text);
}

/** Lower-case final extension of a filename ("" when it has none). */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function reflectionRadiation(cell?: number, cif?: ReturnType<typeof parseCifReflections>, remarks: string[] = []): { radiation: Radiation } & Pick<LoadedReflections, "radiationNamed" | "probeNamed" | "noWavelength"> {
  const named = cif?.named;
  const embedded = cif?.format === "shelx-cif";
  const several = named?.kinds?.map((k) => ({ xray: "X-rays", neutron: "neutrons", electron: "electrons" })[k]).join(" and ");
  // Electrons cannot be calculated: beside them, one other probe is left.
  const usable = named?.kinds?.filter((k) => k !== "electron");
  const probe = named?.kind ?? (usable?.length === 1 ? usable[0] : undefined);
  if (named?.wavelength !== undefined) {
    const { wavelength, kind, name } = named;
    const xray = probe ? probe === "xray" : embedded || cell !== undefined;
    const radiation: Radiation = xray ? { kind: "xray", wavelength, polarization: 0.5 } : { kind: "neutron", wavelength };
    if (!kind) {
      remarks.push(`The CIF gives λ ${wavelength} Å but ${several ? `names ${several}` : "names no probe"}. MATERIA assumed ${xray ? "X-rays" : "neutrons"}. Change the probe if that is wrong`);
      return { radiation };
    }
    return { radiation, radiationNamed: `${xray ? "X-ray" : "neutron"}${name ? ` ${name}` : ""}, λ ${wavelength} Å, as the CIF names it`, probeNamed: { kind } };
  }
  // Embedded HKL without a wavelength keeps its own default, even with CELL; so does a file that names neutrons.
  const useCell = !embedded && cell !== undefined && probe !== "neutron";
  const says = `The CIF names ${several ?? (probe === "xray" ? "X-rays" : "neutrons")} but gives no wavelength.`;
  const own = named?.kind ? { probeNamed: { kind: named.kind }, noWavelength: says } : {};
  if (named) {
    if (probe === "xray" && !useCell) {
      const line = DISPERSION_LINES.find((l) => l.name === `${named.tube} Kα`) ?? DISPERSION_LINES.find((l) => l.name === "Mo Kα")!;
      remarks.push(`${says} MATERIA assumed X-rays at ${line.wavelength} Å (${line.name}). Change it if that is wrong`);
      return { radiation: { kind: "xray", wavelength: line.wavelength, polarization: 0.5 }, ...own };
    }
    remarks.push(`${says} MATERIA used ${useCell ? `X-rays at ${cell} Å` : "neutrons at 1.54 Å"}`);
  }
  return useCell
    ? { radiation: { kind: "xray", wavelength: cell, polarization: 0.5 }, radiationNamed: `X-ray, λ ${cell} Å, as the structure file's CELL gives it`, probeNamed: { kind: "xray", cell: true }, ...own }
    : { radiation: { kind: "neutron", wavelength: 1.54 }, ...own };
}

/** The page and the single-crystal tool use the same measurement, radiation and reading notes. */
export function loadShelxDataset(text: string, id: string, name: string, skipForwardBeam: boolean, opts: LoadReflectionOptions = {}):
  (LoadedReflections & { format: "shelx" | "shelx-cif" | "fcf" }) | null {
  const remarks: string[] = [];
  const cif = parseCifReflections(text, { skipForwardBeam }, remarks);
  if (!cif && extensionOf(name) !== "hkl") return null;
  const parsed = cif ?? parseShelxHkl(text, { skipForwardBeam, ...(opts.hklf !== undefined ? { hklf: opts.hklf } : {}) });
  const { radiation, ...named } = reflectionRadiation(opts.wavelength, cif, remarks);
  if (parsed.fromF) remarks.push(squaredFromText(parsed.fromF));
  const reflections: SingleCrystalReflection[] = parsed.reflections.map((r) => ({
    h: r.h, k: r.k, l: r.l, iObs: r.intensity, sigma: r.sigma, ...(parsed.hasBatches && r.batch !== undefined ? { batch: r.batch } : {}),
  }));
  return {
    dataset: { id, name, radiation, reflections, ...(parsed.listing ? { origin: "refinement-listing" as const } : {}), ...(parsed.fromF ? { squaredFrom: parsed.fromF } : {}) },
    kept: reflections.length,
    dropped: parsed.skipped,
    forwardBeamSkipped: parsed.forwardBeamSkipped,
    format: cif?.format ?? "shelx",
    ...named,
    ...(remarks.length ? { remarks } : {}),
  };
}

/**
 * Build a single-crystal dataset from a reflection file, using observed |F|² as
 * the intensity. GSAS-II `*_hkl.dat` lists are multi-phase (the histogram sees
 * every phase), so reflections are filtered to those whose (h,k,l) reproduces
 * the file's d-spacing **in this structure's cell** — dropping impurity-phase
 * reflections the loaded model cannot describe. A plain `h k l Iobs [σ]` list is
 * taken as-is (no d column to filter on).
 *
 * Format routing is deliberate, not one permissive whitespace splitter: a SHELX
 * `.hkl` is FIXED-COLUMN (`3I4,2F8.2,I4`, so an intensity ≥ 10000.00 butts
 * against `l` and whitespace-splitting silently reads σ as the intensity) and a
 * `.fcf` is a CIF loop whose column ORDER is declared in its header (LIST 4
 * writes F²calc before F²meas, so taking columns 4–6 positionally reads the
 * calculated intensity as observed). Each goes to its own reader; the generic
 * splitter keeps the plain `h k l I σ` lists and hand-edited files.
 */
export function loadReflectionDataset(
  text: string,
  structure: StructureModel,
  datasetId: string,
  name: string,
  opts: LoadReflectionOptions = {},
): LoadedReflections {
  // A `0 0 0` row is the forward beam in a nuclear file (dropped) but the
  // satellite at k itself in a fundamental-indexed magnetic file (kept).
  const skipForwardBeam = opts.role !== "magnetic";
  if (looksLikeFullProfInt(text)) {
    const parsed = parseFullProfInt(text, { skipForwardBeam });
    const wavelength = parsed.wavelength ?? 1.0;
    // The page's own reflections have their real indices; the magnetic partner's are fundamentals about one k.
    const placed = opts.role === "magnetic" ? aboutOneK(parsed) : atSatellites(parsed);
    const remarks = [listedText(parsed), placed.said].filter((t) => t !== null);
    return {
      dataset: { id: datasetId, name, radiation: { kind: "neutron", wavelength }, reflections: placed.reflections, ...(placed.k ? { propagation: placed.k } : {}), ...(placed.kVectors ? { kVectors: placed.kVectors } : {}), ...(parsed.fromF ? { squaredFrom: parsed.fromF } : {}) },
      kept: parsed.reflections.length,
      dropped: parsed.skipped - parsed.forwardBeamSkipped,
      forwardBeamSkipped: parsed.forwardBeamSkipped,
      format: "fullprof",
      ...(remarks.length > 0 ? { remarks } : {}),
    };
  }
  if (isGsasReflectionList(text)) {
    const rows = parseReflectionList(text);
    const reflections: SingleCrystalReflection[] = [];
    let dropped = 0;
    for (const r of rows) {
      const d = dSpacing(structure.cell, r.h, r.k, r.l);
      if (Number.isFinite(d) && Math.abs(d - r.d) / r.d < 0.01) {
        reflections.push({ h: r.h, k: r.k, l: r.l, iObs: r.foSq });
      } else {
        dropped++;
      }
    }
    return {
      dataset: { id: datasetId, name, radiation: { kind: "neutron-tof" }, reflections },
      kept: reflections.length,
      dropped,
      forwardBeamSkipped: 0,
      format: "gsas",
    };
  }
  // A TOPAZ time-of-flight file before SHELX: its first 32 columns are HKLF 4,
  // and a SHELX read would drop each reflection's wavelength.
  if (looksLikeSnsTofHkl(text)) {
    const parsed = parseSnsTofHkl(text);
    return {
      dataset: { id: datasetId, name, radiation: { kind: "neutron-tof" }, reflections: parsed.reflections },
      kept: parsed.reflections.length,
      dropped: parsed.skipped,
      forwardBeamSkipped: 0,
      format: "sns-tof",
    };
  }
  const shelx = loadShelxDataset(text, datasetId, name, skipForwardBeam, opts);
  if (shelx) return shelx;
  const { radiation, ...named } = reflectionRadiation(opts.wavelength);
  const { reflections, forwardBeamSkipped, leftOut } = parseHklRows(text, { skipForwardBeam });
  return {
    dataset: { id: datasetId, name, radiation, reflections },
    kept: reflections.length,
    dropped: leftOut.length,
    leftOut,
    forwardBeamSkipped,
    format: "list",
    ...named,
  };
}

/** Whether these data are that file's: Back and Forward put a copy on the page. */
export const isDataOf = ({ dataset: { name, radiation }, kept }: LoadedReflections, data: SingleCrystalDataset): boolean => name === data.name && kept === data.reflections.length && JSON.stringify(radiation) === JSON.stringify(data.radiation);

/** Where the page calculates with another probe than the file names: one sentence, else null. */
export function otherProbe({ probeNamed, radiationNamed, dataset }: LoadedReflections, page: SingleCrystalWorkspace["probe"] | null): string | null {
  // Neutrons without a wavelength are no contradiction to time of flight.
  if (!page || !probeNamed || probeNamed.kind === page || (page === "neutron-tof" && probeNamed.kind === "neutron" && !radiationNamed)) return null;
  const set = { xray: "X-rays", neutron: "neutrons", "neutron-tof": "time-of-flight neutrons" }[page];
  const says = probeNamed.kind === "xray" ? "X-rays" : page === "neutron-tof" ? "neutrons of one wavelength" : "neutrons";
  return `${probeNamed.cell ? "The structure file's CELL gives" : `“${dataset.name}” names`} ${says}, but the page is set to ${set}. If the ${probeNamed.cell ? "structure " : ""}file is right, switch the probe on the page.`;
}

/** The reader's notice for such a page: the wavelength assumed (where the page takes the file's), not the file's probe. */
export function otherProbeNote({ noWavelength, remarks, dataset: { name, radiation } }: LoadedReflections, takesWavelength: boolean): string | null {
  const assumed = takesWavelength && "wavelength" in radiation ? `${noWavelength} MATERIA assumed λ ${radiation.wavelength} Å. Change it if that is wrong` : noWavelength?.slice(0, -1);
  return readNote({ remarks: remarks?.map((r) => (noWavelength && r.startsWith(noWavelength) ? assumed! : r)) ?? [] }, name);
}

/**
 * Status-message suffix naming what a reflection load left out, e.g.
 * " (1 dropped, 1 forward-beam 0 0 0 row skipped)" — "" when nothing was.
 */
/** How the page's notice of the reader's remarks begins: the next data file replaces it. */
export const READ_NOTE = "Read “";

/** The page's notice of what the reader did with the file, or null when there is nothing to say. */
export function readNote(loaded: Pick<LoadedReflections, "remarks">, fileName: string): string | null {
  return loaded.remarks?.length ? `${READ_NOTE}${fileName}”: ${loaded.remarks.join(". ")}.` : null;
}

export function describeDrops(loaded: LoadedReflections): string {
  const parts: string[] = [];
  if (loaded.dropped > 0) parts.push(`${loaded.dropped} dropped`);
  if (loaded.forwardBeamSkipped > 0) {
    parts.push(`${loaded.forwardBeamSkipped} forward-beam 0 0 0 row${loaded.forwardBeamSkipped === 1 ? "" : "s"} skipped`);
  }
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

/**
 * A structural refinement parameter set for a loaded structure + reflection
 * dataset: an auto-estimated overall scale (freed) and a per-site isotropic B
 * (freed — always safe, no symmetry-direction constraint). Positions/occupancies
 * are intentionally omitted: those can carry special-position constraints the
 * minimal engine does not enforce, so freeing them blindly could break symmetry.
 */
export function structuralParameters(
  structure: StructureModel,
  dataset: SingleCrystalDataset,
): { parameters: RefinementParameter[]; bindings: ParameterBinding[] } {
  const bindings: ParameterBinding[] = [{ parameterId: "scale", kind: "scale", targetId: dataset.id }];
  const scaleGuess = startingSxParams(structure, dataset, bindings)[0]!.value;

  const parameters: RefinementParameter[] = [
    { id: "scale", label: "scale", kind: "scale", value: scaleGuess, initialValue: scaleGuess, min: 0, fixed: false },
  ];
  for (const site of structure.sites) {
    if (site.adp.kind !== "isotropic") continue;
    const b = site.adp.bIso;
    parameters.push({
      id: `${site.label}_Biso`,
      label: `${site.label} B (Å²)`,
      kind: "bIso",
      value: b,
      initialValue: b,
      min: 0,
      fixed: false,
    });
    bindings.push({ parameterId: `${site.label}_Biso`, kind: "bIso", targetId: structure.id, targetKey: site.label });
  }
  return { parameters, bindings };
}
