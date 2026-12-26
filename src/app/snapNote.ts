/**
 * The notice a structure file's load shows when sites were placed exactly on
 * their special positions (specialPositions.ts): which, and by how much; the
 * warning beside it for atoms left almost on one; and the line of an opened
 * project for those that stay as saved. User-facing lines only; nothing the
 * Agent reads.
 */
import type { KeptPosition, NearSpecial, SiteSnap } from "@/core/crystal/specialPositions";

/** How many sites a line names before "and N more". */
const LISTED = 6;

const angstrom = (d: number): string => (d >= 0.001 ? d.toFixed(4) : d.toPrecision(2));

/** The line, or null when no site moved. */
export function snapNote(snapped: readonly SiteSnap[], file?: string): string | null {
  if (snapped.length === 0) return null;
  const n = snapped.length;
  const listed = snapped.slice(0, LISTED).map((s, i) => `${s.label} ${i === 0 ? "moved " : ""}${angstrom(s.shiftAngstrom)} Å`);
  const more = n > LISTED ? `, and ${n - LISTED} more` : "";
  return `Placed ${n === 1 ? "1 site" : `${n} sites`} exactly on ${n === 1 ? "its special position" : "their special positions"} (${file ? `${file} rounds` : "the file rounds"} ${n === 1 ? "it" : "them"}): ${listed.join(", ")}${more}.`;
}

/** The warning for atoms almost on a special position, which stay where they are (nearSpecialPositions), or null. */
export function nearNote(near: readonly NearSpecial[]): string | null {
  if (near.length === 0) return null;
  const n = near.length;
  const listed = near.slice(0, LISTED).map((s, i) => i === 0
    ? `${s.label}, ${angstrom(s.distance)} Å from its own symmetry copy, is counted ${s.times} times in the cell (on the special position: ${s.special})`
    : `${s.label} ${angstrom(s.distance)} Å, ${s.times} (${s.special})`);
  const more = n > LISTED ? `; and ${n - LISTED} more` : "";
  return n === 1
    ? `1 atom is almost on a special position: ${listed[0]}. Write its coordinates with more decimals, or ignore this if the atom is truly split.`
    : `${n} atoms are almost on a special position: ${listed.join("; ")}${more}. Write their coordinates with more decimals, or ignore this if the atoms are truly split.`;
}

/** The line for atoms of an opened project that a load of their structure file would place and the opening leaves (keptPositions), or null. */
export function keptNote(kept: readonly KeptPosition[]): string | null {
  if (kept.length === 0) return null;
  const n = kept.length;
  const listed = kept.slice(0, LISTED).map((s, i) => (i === 0 ? `${s.label} is counted ${s.times} times in the cell (on the special position: ${s.special})` : `${s.label} ${s.times} (${s.special})`));
  const more = n > LISTED ? `; and ${n - LISTED} more` : "";
  return n === 1
    ? `1 atom in this project is almost on a special position and stays as saved: ${listed[0]}. Replacing the structure with its file can place it, but the model then starts again from that file.`
    : `${n} atoms in this project are almost on a special position and stay as saved: ${listed.join("; ")}${more}. Replacing the structure with its file can place them, but the model then starts again from that file.`;
}

/** The notice for sites a SHELX file ties by a free variable, which the snap leaves as read (shelxIns.ts), or null. */
export function tiedNote(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  return labels.length === 1
    ? `${labels[0]} left as read: its coordinates are tied by a free variable.`
    : `${labels.join(", ")} left as read: their coordinates are tied by free variables.`;
}
