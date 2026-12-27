/**
 * The notice a structure file's load shows when sites were placed exactly on
 * their special positions (specialPositions.ts): which, and by how much; the
 * warning beside it for atoms left almost on one; and the line of an opened
 * project for those that are not moved onto one. One line for an atom: one that moved on
 * a coordinate and is still off its special position is not called placed.
 * User-facing lines only; nothing the Agent reads.
 */
import { nearSpecialPositions, type KeptPosition, type NearSpecial, type SiteSnap } from "@/core/crystal/specialPositions";
import type { StructureModel } from "@/core/crystal/types";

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
    ? `1 atom in this project is almost on a special position and is not moved onto it: ${listed[0]}. Replacing the structure with its file may place it, but the model then starts again from that file.`
    : `${n} atoms in this project are almost on a special position and are not moved onto it: ${listed.join("; ")}${more}. Replacing the structure with its file may place them, but the model then starts again from that file.`;
}

/** The notice for sites a SHELX file ties by a free variable, which the snap leaves as read (shelxIns.ts), or null. */
export function tiedNote(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  return labels.length === 1
    ? `${labels[0]} left as read: its coordinates are tied by a free variable.`
    : `${labels.join(", ")} left as read: their coordinates are tied by free variables.`;
}

/** Notes side by side in one notice, or null when there is none. */
export const joinedNotes = (...notes: readonly (string | null | undefined)[]): string | null => notes.filter(Boolean).join(" ") || null;

/** The atoms that moved and are not among those `left` off their special positions. */
export const placedOf = (snapped: readonly SiteSnap[], left: readonly { readonly index: number }[]): SiteSnap[] => snapped.filter((s) => !left.some((l) => l.index === s.index));

/** What a structure file's load says of its atoms' places: those placed, those a free variable ties (SHELX) and those left almost on a special position. */
export function siteNotes(structure: StructureModel, snapped: readonly SiteSnap[], file: string, tied: { readonly leftAsRead: readonly string[]; readonly leftAsReadAt: readonly number[] } = { leftAsRead: [], leftAsReadAt: [] }): string | null {
  const near = nearSpecialPositions(structure).filter((n) => !tied.leftAsReadAt.includes(n.index));
  return joinedNotes(snapNote(placedOf(snapped, near), file), tiedNote(tied.leftAsRead), nearNote(near));
}

/**
 * The notice once the page goes to another step of the history: what the notice
 * said of the atoms' places (`shown`) gives way to what holds there (`now`), and
 * its other notes stay. A line that still holds and was dismissed stays away.
 */
export function noticeAtStep(notice: string | null, shown: string | null, now: string | null): string | null {
  if (shown && notice?.includes(shown)) {
    const [before, after] = [notice.slice(0, notice.indexOf(shown)), notice.slice(notice.indexOf(shown) + shown.length)];
    return joinedNotes(before.trim(), now, after.trim());
  }
  return now && shown?.includes(now) ? notice : joinedNotes(notice, now);
}
