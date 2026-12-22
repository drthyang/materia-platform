/**
 * The single-crystal page's FullProf `.int` export: the reflections as one
 * file, or the `_nuc` + `_mag` pair a joint session loads back.
 */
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

const same = (a: Vec3, b: Vec3): boolean => a.every((c, i) => Math.abs(c - b[i]!) < 1e-6);

/** That the panel's k is not the one the magnetic file gives, or null. */
export function otherK(magnetic: Pick<SingleCrystalDataset, "propagation"> | null | undefined, text: readonly [string, string, string]): string | null {
  const [file, typed] = [magnetic?.propagation, panelK(text)];
  return file && typed && !same(file, typed) ? `The magnetic file gives k = ${vectorText(file)}; the panel has ${vectorText(typed)}.` : null;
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
