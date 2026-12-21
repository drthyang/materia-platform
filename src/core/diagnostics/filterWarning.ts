/**
 * The single-crystal page's σ filter (SHELX's OMIT) against the model as it is:
 * what to know when it cuts much of the measurement, in one place for the page
 * and for the Agent's card.
 */

export interface FilterCut {
  /** Reflections kept by the omissions and the resolution range, and those of them the filter leaves out. */
  readonly all: number;
  readonly cut: number;
  /** The magnetic satellites among them; 0 without a magnetic model. */
  readonly satellites: number;
  readonly cutSatellites: number;
}

/** It leaves nothing, more than half of the satellites (which a wrong moment does, and then no moment moves), or more than half of all; null otherwise. */
export function filterWarningText({ all, cut, satellites, cutSatellites }: FilterCut): string | null {
  if (cut === 0) return null;
  if (cut >= all) return `There is no reflection to fit: the filter leaves out all ${all}. Switch it off or raise its limit, and check the scale.`;
  if (cutSatellites > satellites / 2) {
    return `The filter leaves out ${cutSatellites} of ${satellites} satellites against the model as it is. The moments show in them: with moments far from the right ones the filter removes the evidence, and they cannot move. Refine with the filter off first.`;
  }
  return cut > all / 2 ? `The filter leaves out ${cut} of ${all} reflections against the model as it is, more than half. Check the model, its scale and the filter's limits before refining with it on.` : null;
}
