/**
 * The notice a structure file's load shows when sites were placed exactly on
 * their special positions (specialPositions.ts): which, and by how much. A
 * user-facing line only; nothing the Agent reads.
 */
import type { StructureModel } from "@/core/crystal/types";
import { nearSpecialSites, type SiteSnap } from "@/core/crystal/specialPositions";

/** How many sites the line names before "and N more". */
const LISTED = 6;

/** Atoms after the first of one name get a free one (O1, O1b, O1c, ...): a saved project needs each name once. A moment given for that name stays on the first. */
export function withUniqueLabels<T extends { structure: StructureModel }>(read: T): T & { labelNote: string | null } {
  const taken = new Set(read.structure.sites.map((site) => site.label));
  const first = new Set(taken);
  const notes: string[] = [];
  const sites = read.structure.sites.map((site) => {
    if (first.delete(site.label)) return site;
    let label = `${site.label}b`;
    for (let n = 2; taken.has(label); n++) label = site.label + ("abcdefghijklmnopqrstuvwxyz"[n] ?? n + 1);
    taken.add(label);
    notes.push(`Another atom named ${site.label} is now ${label}.`);
    return { ...site, label };
  });
  return { ...read, structure: { ...read.structure, sites }, labelNote: notes.join(" ") || null };
}

const angstrom = (d: number): string => (d >= 0.001 ? d.toFixed(4) : d.toPrecision(2));

/** The line, or null when no site moved. */
export function snapNote(snapped: readonly SiteSnap[], file?: string): string | null {
  if (snapped.length === 0) return null;
  const n = snapped.length;
  const listed = snapped.slice(0, LISTED).map((s, i) => `${s.label} ${i === 0 ? "moved " : ""}${angstrom(s.shiftAngstrom)} Å`);
  const more = n > LISTED ? `, and ${n - LISTED} more` : "";
  return `Placed ${n === 1 ? "1 site" : `${n} sites`} exactly on ${n === 1 ? "its special position" : "their special positions"} (${file ? `${file} rounds` : "the file rounds"} ${n === 1 ? "it" : "them"}): ${listed.join(", ")}${more}.`;
}

/** The notice for sites a SHELX file ties by a free variable, which the snap leaves as read (shelxIns.ts), or null. */
export function tiedNote(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  return labels.length === 1
    ? `${labels[0]} left as read: its coordinates are tied by a free variable.`
    : `${labels.join(", ")} left as read: their coordinates are tied by free variables.`;
}

/**
 * The notice for atoms almost on a special position in a structure just read
 * from its file, or null. For a file's load only: a saved project's fit can
 * have moved its atoms off the stored positions this counts. `heldByPage`
 * false, for a parent structure: the page's model is then the loaded child,
 * so the line gives no counts.
 */
export function nearSpecialNote(structure: StructureModel, heldByPage = true): string | null {
  const near = nearSpecialSites(structure);
  if (near.length === 0) return null;
  const one = near.length === 1;
  const names = near.slice(0, LISTED).map((s, i) =>
    !heldByPage ? s.label
    : i === 0 ? `${one ? "it" : s.label} is counted ${s.count} times in the cell, on the position it would be ${s.specialCount}`
    : `${s.label} ${s.count}, on the position ${s.specialCount}`);
  const listed = names.join(heldByPage ? "; " : ", ") + (near.length > LISTED ? `${heldByPage ? ";" : ","} and ${near.length - LISTED} more` : "");
  const what = one
    ? `${near[0]!.label} is almost on a special position: as written in the file ${heldByPage ? listed : "it is counted more times in the cell than on that position"}.`
    : `${near.length} atoms are almost on special positions${heldByPage ? `. As written in the file, ${listed}` : ` and are counted more times in the cell than on them: ${listed}`}.`;
  return one
    ? `${what} If it belongs there, write that position to four decimals in the file (1/3 as 0.3333) and load it again. If the atom is truly split, ignore this.`
    : `${what} If they belong there, write those positions to four decimals in the file (1/3 as 0.3333) and load it again. If an atom is truly split, ignore this for it.`;
}
