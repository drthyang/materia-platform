/**
 * The warning for a refinement cycle that moved an atom far (THY-128), worded
 * once: the page's result, the Agent's refine output, assess_refinement and
 * the reports all state it with these words. One plain line, and the longer
 * account for the "?".
 */

import type { LargeAtomMove, RefinementResult } from "@/core/refinement/types";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";

export interface AtomMoveReading {
  /** One line: the atom, how far it moved, in which cycle. */
  readonly summary: string;
  /** What it usually means and what to check. */
  readonly detail: string;
  /** The largest move among the cycles over the limit. */
  readonly largest: LargeAtomMove;
  /** How many cycles moved an atom farther than the limit. */
  readonly cycles: number;
}

export const ATOM_MOVE_DETAIL =
  "A cycle normally moves an atom by a small fraction of a bond length. A move this large means the step left the neighbourhood the fit started in: a start far from the minimum, or a row with no size of its own to limit its first step (a mode amplitude at 0). The warning changes no number of the fit. Check the refined positions and distances before using them; if they are wrong, go back to the values before this refinement and free fewer position rows at a time. The move is the distance between the atom's positions before and after the cycle, lattice translations removed; in a Prefit or an Escape restart, a cycle is measured from that restart's own start.";

/** What the Agent's refine output adds to the one line: the check to make, in a sentence. */
export const ATOM_MOVE_ADVICE =
  "A step this large usually left the neighbourhood the fit started in: check the refined positions and distances before going on. The warning changes no number of the fit.";

/** How far, in words: two decimals where they read above the limit, three where those do, else "just over" it (0.5019 as 0.502). */
function movedBy(distance: number): string {
  for (const digits of [2, 3]) {
    const text = distance.toFixed(digits);
    if (Number(text) > ATOM_MOVE_WARNING) return `moved ${text} Å`;
  }
  return `moved just over ${ATOM_MOVE_WARNING} Å`;
}

/** The warning for a result, or undefined when no cycle moved an atom farther than the limit. */
export function atomMoveReading(result: Pick<RefinementResult, "diagnostics"> | null | undefined): AtomMoveReading | undefined {
  const moves = result?.diagnostics?.largeAtomMoves ?? [];
  if (moves.length === 0) return undefined;
  const largest = moves.reduce((a, b) => (b.distance > a.distance ? b : a));
  const atom = largest.phase ? `${largest.atom} (${largest.phase})` : largest.atom;
  const cycle = `${largest.pass !== undefined ? `pass ${largest.pass}, ` : ""}cycle ${largest.cycle}${largest.stage ? ` of stage ${largest.stage}` : ""}`;
  const moved = `${atom} ${movedBy(largest.distance)} in ${cycle}`;
  const summary = moves.length === 1
    ? `${moved}: more than ${ATOM_MOVE_WARNING} Å in one cycle.`
    : `${moved}, the largest of ${moves.length} cycles that each moved an atom more than ${ATOM_MOVE_WARNING} Å.`;
  return { summary, detail: ATOM_MOVE_DETAIL, largest, cycles: moves.length };
}
