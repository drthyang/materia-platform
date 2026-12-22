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

/** It leaves nothing, more than half of the satellites (which a wrong moment does, leaving little to correct it), or more than half of all; null otherwise. */
export function filterWarningText({ all, cut, satellites, cutSatellites }: FilterCut): string | null {
  if (cut === 0) return null;
  if (cut >= all) return `There is no reflection to fit: the filter leaves out all ${all}. Switch it off or loosen its limits, and check the model and its scale.`;
  if (cutSatellites > satellites / 2) {
    const left = satellites - cutSatellites;
    return `The filter leaves out ${cutSatellites} of ${satellites} satellites against the model as it is, so ${left === 0 ? "none is" : left === 1 ? "1 is" : `${left} are`} left to fit the moments. With moments far from the right ones it cuts the reflections they show in, and the fit can end at wrong moments. Refine with the filter off first.`;
  }
  return cut > all / 2 ? `The filter leaves out ${cut} of ${all} reflections against the model as it is, more than half. Check the model, its scale and the filter's limits before refining with it on.` : null;
}

export interface FilterLimits {
  /** |Fo² − Fc²|/σ above which a reflection is cut; 0 or less: no σ cut. */
  readonly cutoffSigma: number;
  /** The extinction factor below which it is cut; absent or null: no such cut. */
  readonly minExtinction?: number | null | undefined;
}

/** The filter's limits as it is switched on: "at 6σ and y ≥ 0.8", "with no σ cut". */
export function filterLimitsText({ cutoffSigma, minExtinction }: FilterLimits): string {
  const y = minExtinction !== undefined && minExtinction !== null ? `y ≥ ${minExtinction}` : null;
  return cutoffSigma > 0 ? `at ${cutoffSigma}σ${y ? ` and ${y}` : ""}` : `with no σ cut${y ? `, ${y}` : ""}`;
}

/** What the filter cuts: "|Δ|/σ > 6 or y < 0.8" (`delta` names the misfit); "nothing" with no limit set. */
export function filterRuleText({ cutoffSigma, minExtinction }: FilterLimits, delta = "|Δ|"): string {
  const rules = [...(cutoffSigma > 0 ? [`${delta}/σ > ${cutoffSigma}`] : []), ...(minExtinction !== undefined && minExtinction !== null ? [`y < ${minExtinction}`] : [])];
  return rules.join(" or ") || "nothing";
}
