"""
The ξ benchmark before and after a change: two runs of run.mjs on the same
files (each a shared-rows and a parent-average result), side by side as
markdown. For each workflow, ξ and noise level:
  - the two-phase ξ / ξ true (median), and how often its 1σ and 95 % intervals
    hold ξ true;
  - the misfit decay's ξ / ξ true (median), and how often ξ ± esd holds it;
  - with the true curves (the decomposition), how often the module's 1σ and
    95 % intervals hold ξ true: the interval's own calibration.
It also says whether any refined value or ξ moved between the runs.

Usage: python compare_runs.py <before-shared.json> <before-parent.json> <after-shared.json> <after-parent.json>
"""

from __future__ import annotations

import json
import sys

import report


def load(path):
    return {r["file"]: r for r in json.load(open(path))["rows"]}


def moved(before, after):
    """The largest change of a refined value, a ξ and an interval bound between the runs, over the files both hold."""
    out = {"values": 0.0, "xi": 0.0, "interval": 0.0, "files": 0}
    for f, a in after.items():
        b = before.get(f)
        if b is None:
            continue
        out["files"] += 1
        for side in ("avg", "local"):
            for k, v in a[side]["values"].items():
                out["values"] = max(out["values"], abs(v - b[side]["values"][k]))
        for key in (("twoPhase", "xi"), ("twoPhase", "d"), ("misfit", "xi")):
            va, vb = a[key[0]][key[1]], b[key[0]][key[1]]
            if va is not None and vb is not None:
                out["xi"] = max(out["xi"], abs(va - vb))
        for k in ("lo", "hi", "lo95", "hi95"):
            va, vb = a["twoPhase"][k], b["twoPhase"][k]
            if va is not None and vb is not None:
                out["interval"] = max(out["interval"], abs(va - vb) / a["xi"])
    return out


def pct(v):
    return "—" if v != v else f"{round(100 * v)} %"


def main() -> None:
    bs, bp, as_, ap = sys.argv[1:5]
    runs = {"before": {"shared": load(bs), "parent": load(bp)}, "after": {"shared": load(as_), "parent": load(ap)}}
    lines = []
    for wf in ("shared", "parent"):
        m = moved(runs["before"][wf], runs["after"][wf])
        lines.append(f"\n**{'Shared rows' if wf == 'shared' else 'Parent average'}** ({m['files']} files; largest change: refined value {m['values']:.1e}, ξ or d {m['xi']:.1e} Å, interval bound {m['interval']:.1e} × ξ true)\n")
        lines.append("| ξ true | noise | two-phase ξ / ξ true | 1σ covers | 95 % covers | misfit ξ / ξ true | ξ ± esd covers | true curves: 1σ covers | 95 % covers |")
        lines.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
        # Only the files both runs hold, so a partial run compares like with like.
        common = [f for f in runs["after"][wf] if f in runs["before"][wf]]
        tb = {(t["xi"], t["snr"]): t for t in report.table({wf: [runs["before"][wf][f] for f in common]})}
        ta = {(t["xi"], t["snr"]): t for t in report.table({wf: [runs["after"][wf][f] for f in common]})}
        for key in sorted(ta, key=lambda k: (k[0], report.SNR_ORDER.index(k[1]))):
            a, b = ta[key], tb.get(key)
            if b is None:
                continue
            clean = key[1] is None

            def cells(t):
                cov = lambda v: "n/a" if clean else pct(v)
                return [f"{t['twoPhase']['median']:.2f}", cov(t["twoPhase"]["cov68"]), cov(t["twoPhase"]["cov95"]),
                        f"{t['misfit']['median']:.2f}", cov(t["misfit"]["cov68"]), cov(t["truth"]["cov68"]), cov(t["truth"]["cov95"])]

            row = [cb if cb == ca else f"{cb} → {ca}" for cb, ca in zip(cells(b), cells(a))]
            lines.append(f"| {key[0]:g} Å | {report.snr_label(key[1])} | " + " | ".join(row) + " |")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
