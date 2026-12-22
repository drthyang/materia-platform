/**
 * The single-crystal page's FullProf `.int` export: the reflections as one
 * file, or the `_nuc` + `_mag` pair a joint session loads back.
 */
import { readK, sameK } from "@/core/magnetic/propagation";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { intRowsOf, severalKText, vectorText, writeFullProfInt } from "@/core/export/fullprofInt";
import type { Vec3 } from "@/core/math/types";

export interface IntExport {
  readonly files: readonly { readonly name: string; readonly text: string }[];
  /** What the files hold that the page has to say. */
  readonly notes: readonly string[];
}

/** One component of k as typed: "1/4", "-1/3" or a decimal; null when it is none. */
function component(text: string): number | null {
  const t = text.trim();
  const fraction = t.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  const v = fraction ? Number(fraction[1]) / Number(fraction[2]) : t === "" ? NaN : Number(t);
  return Number.isFinite(v) ? v : null;
}

/** The magnetic panel's k as typed, or null while a component is empty or no number. */
export function panelK(text: readonly [string, string, string]): Vec3 | null {
  const k = text.map(component);
  return k.some((c) => c === null) ? null : (k as unknown as Vec3);
}

/** That the panel's k is not the one the magnetic file gives (as the supercell reads them: 0.3333 is ⅓), or null. */
export function otherK(magnetic: Pick<SingleCrystalDataset, "propagation"> | null | undefined, text: readonly [string, string, string]): string | null {
  const [file, typed] = [magnetic?.propagation, panelK(text)];
  return file && typed && !sameK(file, typed) ? `The magnetic file gives k = ${vectorText(file)}; the panel has ${vectorText(typed)}.` : null;
}

/** The panel's text for a k, as it fills itself in from a magnetic file. */
export const kTextOf = (k: Vec3): [string, string, string] => [String(k[0]), String(k[1]), String(k[2])];

/**
 * The panel's k text when a magnetic file is loaded: the file's k fills a blank
 * panel, and replaces one the panel filled in itself from an earlier file and
 * nobody changed since (`filled`, that text); a k the user typed stays. On
 * `opening` a page (a project or a step), where the panel's own history is not
 * kept, a panel that is the file's k counts as filled from it: a later file
 * replaces it.
 */
export function kTextOnFile(text: readonly [string, string, string], filled: readonly [string, string, string] | null, fileK: Vec3 | undefined, opening = false): { readonly text: [string, string, string]; readonly filled: [string, string, string] | null } {
  const blank = text.every((c) => c.trim() === "");
  if (opening && !blank) {
    const typed = panelK(text);
    return { text: [text[0], text[1], text[2]], filled: fileK && typed && sameK(fileK, typed) ? [text[0], text[1], text[2]] : null };
  }
  const untouchedFill = filled !== null && text.every((c, i) => c === filled[i]);
  if (fileK && (blank || untouchedFill)) return { text: kTextOf(fileK), filled: kTextOf(fileK) };
  return { text: [text[0], text[1], text[2]], filled: untouchedFill ? [filled[0], filled[1], filled[2]] : null };
}

/** What the panel asks for when no k is typed and the magnetic file gives none. */
export const NO_K = "Type the three components of the propagation vector k, as fractions (1/4) or decimals.";

/**
 * The k the supercell fit and the combined file are built for (the owner's rule,
 * 2026-12-22): the panel's when it is typed, the magnetic file's when it is not;
 * refused, with the reason, when a typed k is not the file's.
 */
export function supercellK(magnetic: Pick<SingleCrystalDataset, "propagation"> | null | undefined, text: readonly [string, string, string]): { readonly k: Vec3 } | { readonly refused: string } {
  const file = magnetic?.propagation;
  const typed = panelK(text);
  // The file's k only for a panel wholly blank: one partly typed, or not a number, is asked again.
  if (!typed && !text.every((c) => c.trim() === "")) return { refused: file ? `${NO_K} Or clear the panel to take the magnetic file's, k = ${vectorText(file)}.` : NO_K };
  // Each component the fraction it is written as (0.3333 is ⅓; 0.50001 is none), as the supercell reads it: the panel's as typed.
  if (typed) {
    const read = readK(text);
    if ("refused" in read) return { refused: `k = ${vectorText(typed)}: ${read.refused}` };
  }
  const other = otherK(magnetic, text);
  if (other) return { refused: `${other} The fit and the combined file need one k: type the file's in the panel, or clear the panel to take it.` };
  if (typed) return { k: (readK(text) as { readonly k: Vec3 }).k };
  if (!file) return { refused: NO_K };
  const read = readK(file);
  return "refused" in read ? { refused: `The magnetic file gives k = ${vectorText(file)}: ${read.refused}` } : { k: read.k };
}

export function intFiles({ name, title, wavelength, nuclear, magnetic, k }: {
  /** The files' name, without its ending. */
  readonly name: string;
  readonly title: string;
  readonly wavelength: number;
  /** The page's reflections: a satellite among them has its real, fractional indices. */
  readonly nuclear: SingleCrystalDataset;
  /** The companion magnetic file: each reflection the fundamental of one at h + k, its own k when it has one. */
  readonly magnetic: SingleCrystalDataset | null;
  /** The magnetic panel's k, as typed. */
  readonly k: readonly [string, string, string];
}): IntExport {
  const options = { title, wavelength };
  // The page's reflections about the list their file gave, when it gave one.
  const page = (): string => { const rows = intRowsOf(nuclear); return writeFullProfInt(rows.reflections, { ...options, ...(rows.kVectors ? { kVectors: rows.kVectors } : {}) }); };
  if (!magnetic) return { files: [{ name: `${name}.int`, text: page() }], notes: [] };
  const several = severalKText(magnetic.reflections);
  if (several) throw new Error(`The pair is not written: the magnetic data ${several}, then export again.`);
  const vector = magnetic.propagation ?? panelK(k);
  if (!vector) throw new Error("The pair is not written: the _mag file needs the propagation vector. The magnetic file did not give one, and k is not typed in the magnetic panel. Type its three components, then export again.");
  const file = `${name}_mag.int`;
  const other = otherK(magnetic, k);
  return {
    files: [
      { name: `${name}_nuc.int`, text: page() },
      { name: file, text: writeFullProfInt(magnetic.reflections.map((r) => ({ ...r, kIndex: 1 })), { ...options, kVectors: [vector] }) },
    ],
    notes: [`${file}: its reflections are written as satellites at k = ${vectorText(vector)}, ${magnetic.propagation ? "as the magnetic file gives it" : "the k in the magnetic panel"}.${other ? ` ${other}` : ""}`],
  };
}
