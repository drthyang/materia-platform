/**
 * The single-crystal page's FullProf `.int` export: the reflections as one
 * file, or the `_nuc` + `_mag` pair a joint session loads back.
 */
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { sizedIntFormat } from "@/core/export/data";
import { hasSatellites, vectorText, writeFullProfInt, type FullProfIntReflection } from "@/core/export/fullprofInt";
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

export function intFiles({ name, title, wavelength, nuclear, magnetic, k }: {
  /** The files' name, without its ending. */
  readonly name: string;
  readonly title: string;
  readonly wavelength: number;
  /** The page's reflections: a satellite among them has its real, fractional indices. */
  readonly nuclear: SingleCrystalDataset;
  /** The companion magnetic file: each reflection the fundamental of one at h + k. */
  readonly magnetic: SingleCrystalDataset | null;
  /** The magnetic panel's k, as typed. */
  readonly k: readonly [string, string, string];
}): IntExport {
  const text = (reflections: readonly FullProfIntReflection[], kVectors?: readonly Vec3[]): string => writeFullProfInt(reflections, {
    title, wavelength,
    ...(kVectors || hasSatellites(reflections) ? { format: sizedIntFormat(reflections, true) } : {}),
    ...(kVectors ? { kVectors } : {}),
  });
  if (!magnetic) return { files: [{ name: `${name}.int`, text: text(nuclear.reflections) }], notes: [] };
  const typed = k.map(component);
  if (typed.some((c) => c === null)) throw new Error(`The pair is not written: the _mag file needs the propagation vector, and k in the magnetic panel is (${k.join(", ")}). Type its three components, then export again.`);
  const vector = typed as unknown as Vec3;
  const file = `${name}_mag.int`;
  return {
    files: [
      { name: `${name}_nuc.int`, text: text(nuclear.reflections) },
      { name: file, text: text(magnetic.reflections.map((r) => ({ ...r, kIndex: 1 })), [vector]) },
    ],
    notes: [`${file}: its reflections are written as satellites at k = ${vectorText(vector)}, the k in the magnetic panel.`],
  };
}
