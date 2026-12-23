/** The switch for weights from the calculated curve, over the powder page's parameters: it changes the whole refinement. */

import { InfoBadge } from "@/app/ui/InfoBadge";

/** What the switch does, for its "?" (docs/LIMITATIONS.md, Low counts). */
const WEIGHTS_HELP = "Off, the default: each point is weighed by its observed count, σ² = y_obs. A point that came out low by chance then has a small σ and pulls harder than one that came out high, so with few counts per point the background and the scale read low. On: by the calculated curve, σ² = max(y_calc, 1), taken anew at each cycle. The 5σ rule: a point more than 5 × √max(y_calc, 1) from the curve keeps the σ of its observed count, so that a peak the model lacks does not pull the fit to itself. Below about 1 count per point the weights are floored at 1, so the fit is close to, not exactly at, the Poisson best fit. Raw counts only: whole numbers with no σ, or with σ = √y at every point. wR with the switch on and wR with it off have different weights and cannot be compared.";

/** `notRawCounts`: why the data are not raw counts, or undefined when they are. */
export function WeightsSwitch({ on, notRawCounts, onChange }: { on: boolean; notRawCounts: string | undefined; onChange: (on: boolean) => void }): JSX.Element {
  const usable = notRawCounts === undefined || on;
  return (
    <>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: usable ? "pointer" : "default", opacity: usable ? 1 : 0.55 }}>
        <input type="checkbox" checked={on} disabled={!usable} onChange={(e) => onChange(e.target.checked)} />
        weights from the calculated curve
      </label>
      <InfoBadge width={320} text={notRawCounts === undefined ? WEIGHTS_HELP : `${WEIGHTS_HELP} These data are not raw counts: ${notRawCounts}. The switch would change nothing.`} />
    </>
  );
}
