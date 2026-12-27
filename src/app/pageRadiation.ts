/**
 * The radiation of the single-crystal page: which probe and wavelength the
 * reflections on it are read with. This is the only place that decides it, for
 * a page as it opens, after another file, and after a change by hand.
 *
 * Each file has its own radiation; the page has its own beside it, for a file
 * that says nothing. The page's own probe is the last one set by hand, else a
 * loaded instrument's, else that of the file the page was opened on. A
 * wavelength typed on the page is kept for the probe it was typed for.
 */
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { PageRadiation, SingleCrystalProbe as Probe, SingleCrystalWorkspace } from "@/core/project/types";

/**
 * What a reflection file says of its radiation: probe and wavelength (a CIF);
 * the probe alone (a CIF); a wavelength alone (a CIF, or the CELL of the SHELX
 * .ins beside it); or neutrons by its format (FullProf .int, TOPAZ, GSAS).
 */
export type FileSays = "full" | "probe" | "wavelength" | "format";

const PROBES: readonly unknown[] = ["xray", "neutron", "neutron-tof"] satisfies readonly Probe[];
const beam = (p: Probe): "xray" | "neutron" => (p === "xray" ? "xray" : "neutron");
const wavelengthOf = (d: SingleCrystalDataset): number | undefined => ("wavelength" in d.radiation ? d.radiation.wavelength : undefined);

/** The page's own radiation as its probe, its wavelength (null: the file's) and its reflections tell it, with no entry of its own. */
function told(probe: Probe, wavelength: number | null, dataset: SingleCrystalDataset): PageRadiation {
  const { kind } = dataset.radiation;
  return {
    probe,
    from: probe === kind ? "file" : "user",
    ...(kind === "xray" ? { wavelength: wavelengthOf(dataset)! } : {}),
    typed: wavelength === null ? {} : { [beam(probe)]: wavelength },
  };
}

/** A page opened on these reflections: its own radiation, and the probe they are read with. */
export function openedOn(dataset: SingleCrystalDataset, says?: FileSays, instrument?: "xray" | "neutron"): { readonly own: PageRadiation; readonly probe: Probe } {
  const { kind } = dataset.radiation;
  const file = told(kind, null, dataset);
  const own: PageRadiation = instrument && instrument !== kind ? { ...file, probe: instrument, from: "instrument" } : file;
  return { own, probe: says === "full" || says === "probe" ? kind : own.probe };
}

/** Another file on the page. */
export function afterFile(before: PageRadiation, dataset: SingleCrystalDataset, says?: FileSays, instrument?: "xray" | "neutron"): { readonly own: PageRadiation; readonly probe: Probe } {
  const { kind } = dataset.radiation;
  const { fileWavelength: _, ...rest } = before;
  const own: PageRadiation = {
    ...rest,
    ...(rest.from !== "user" && instrument && instrument !== beam(rest.probe) ? { probe: instrument, from: "instrument" as const } : {}),
    ...(says === "full" ? { fileWavelength: "first" as const } : says && says !== "probe" && wavelengthOf(dataset) !== undefined ? { fileWavelength: "given" as const } : {}),
  };
  const byFile =
    // A CIF that names neutrons without a wavelength does not say whether they are time of flight.
    says === "full" || (says === "probe" && beam(own.probe) !== kind)
    // X-rays that only came with the page's first file do not hold for a neutron format.
    || (says === "format" && own.probe === "xray" && own.from === "file" && instrument !== "xray");
  return { own, probe: byFile ? kind : own.probe };
}

/** Probe or wavelength set by hand. */
export function afterHand(before: PageRadiation, probe: Probe, dataset: SingleCrystalDataset, update: { readonly probe?: Probe; readonly wavelength?: number }): PageRadiation {
  const { fileWavelength, ...rest } = before;
  // Typed over the wavelength the file names: it goes first from now on.
  const over = update.wavelength !== undefined && beam(probe) === beam(dataset.radiation.kind);
  return {
    ...rest,
    ...(update.probe !== undefined ? { probe: update.probe, from: "user" as const } : {}),
    ...(update.wavelength !== undefined ? { typed: { ...rest.typed, [beam(probe)]: update.wavelength } } : {}),
    ...(fileWavelength ? { fileWavelength: over ? ("given" as const) : fileWavelength } : {}),
  };
}

/** The wavelength that goes in place of the file's, or null: the file's, else 1.54 Å. */
export function wavelengthFor(own: PageRadiation, probe: Probe, dataset: SingleCrystalDataset): number | null {
  const { kind } = dataset.radiation;
  if (own.fileWavelength === "first" && beam(probe) === beam(kind)) return null;
  const typed = own.typed[beam(probe)];
  if (typed !== undefined) return typed;
  return probe === "xray" && kind !== "xray" && !own.fileWavelength ? own.wavelength ?? null : null;
}

const length = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
/** The typed wavelengths, in one order. */
const inOrder = (typed: { readonly xray?: unknown; readonly neutron?: unknown }): PageRadiation["typed"] => ({ ...(length(typed.xray) ? { xray: typed.xray } : {}), ...(length(typed.neutron) ? { neutron: typed.neutron } : {}) });

/** What a project keeps of it: nothing where probe, wavelength and reflections tell the same. */
export function savedPageRadiation(own: PageRadiation, probe: Probe, wavelength: number | null, dataset: SingleCrystalDataset): PageRadiation | undefined {
  const { fileWavelength, ...rest } = own;
  const neutrons = dataset.radiation.kind !== "xray";
  // Kept only where the order of the wavelengths can still matter.
  const matters = fileWavelength === "first" ? own.typed[beam(dataset.radiation.kind)] !== undefined || (neutrons && own.wavelength !== undefined) : fileWavelength === "given" && neutrons && own.wavelength !== undefined;
  const text = (r: PageRadiation): string => JSON.stringify([r.probe, r.from === "file", r.wavelength, r.typed.xray, r.typed.neutron]);
  if (!matters && text(own) === text(told(probe, wavelength, dataset))) return undefined;
  return { ...rest, typed: inOrder(rest.typed), ...(matters ? { fileWavelength: fileWavelength! } : {}) };
}

/** The page's own radiation of a saved page; a missing or damaged field is told from the rest. */
export function readPageRadiation(ws: SingleCrystalWorkspace, probe: Probe): PageRadiation {
  const plain = told(probe, ws.wavelength ?? null, ws.dataset);
  const saved = record(ws.pageRadiation);
  if (!PROBES.includes(saved.probe)) return plain;
  return {
    probe: saved.probe as Probe,
    from: saved.from === "user" || saved.from === "instrument" || saved.from === "file" ? saved.from : plain.from,
    ...(length(saved.wavelength) ? { wavelength: saved.wavelength } : {}),
    typed: inOrder(record(saved.typed)),
    ...(saved.fileWavelength === "first" || saved.fileWavelength === "given" ? { fileWavelength: saved.fileWavelength } : {}),
  };
}

/** The saved choice of the ADP model for the hydrogens; undefined: none. */
export function savedHydrogensIsotropic(ws: SingleCrystalWorkspace): boolean | undefined {
  const { hydrogensIsotropic } = record(ws.pageRadiation);
  return typeof hydrogensIsotropic === "boolean" ? hydrogensIsotropic : undefined;
}

const record = (v: unknown): Readonly<Record<string, unknown>> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
