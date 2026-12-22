"""
The joint fit on the ξ benchmark against the two-step reading: for each
workflow, ξ and noise level, ξ read / ξ true (median, 16–84 %) and how often
each interval holds ξ true. Two-step: the module's Δχ² intervals. Joint: ±esd
and ±1.96 esd, the esd the engine's curvature × reduced χ², scaled by
√(N/N_ind) (pdfTwoPhaseJoint.ts).

Usage: python joint_table.py <results.json> [<results.json> …]   (rows of run.mjs with --joint)
"""

from __future__ import annotations

import json
import sys

import numpy as np

import report


def main() -> None:
    rows = []
    for path in sys.argv[1:]:
        rows += json.load(open(path))["rows"]
    by_wf = {}
    for r in rows:
        by_wf.setdefault(r["average"], []).append(r)
    modes = [m for m in ("hold", "free") if any(m in (r.get("joint") or {}) for r in rows)]
    pct = lambda v: "—" if v != v else f"{round(100 * v)} %"
    out = []
    for wf, wrows in by_wf.items():
        out.append(f"\n**{wf}** ({len(wrows)} files)\n")
        head = "| ξ true | noise | two-phase, two-step | 1σ / 95 % hold |" + "".join(f" joint, local rows {m} | ±esd / ±1.96 esd hold |" for m in modes)
        out.append(head)
        out.append("|" + " --- |" * (4 + 2 * len(modes)))
        pooled = {k: [] for k in ["twoPhase"] + [f"joint:{m}" for m in modes]}
        for xi in sorted({r["xi"] for r in wrows}):
            for snr in report.SNR_ORDER:
                sel = [r for r in wrows if r["xi"] == xi and r["snr"] == snr]
                if not sel:
                    continue
                clean = snr is None
                cells = []
                for key in ["twoPhase"] + [f"joint:{m}" for m in modes]:
                    st = report.stats(sel, key)
                    rng = f"{st['median']:.2f}" if clean else f"{st['median']:.2f} ({st['p16']:.2f}–{st['p84']:.2f})"
                    if st["none"]:
                        rng += f"; {st['none']} none"
                    cov = "n/a" if clean else f"{pct(st['cov68'])} / {pct(st['cov95'])}"
                    cells += [rng, cov]
                    if not clean:
                        pooled[key].append((st["cov68"], st["cov95"], len(sel)))
                out.append(f"| {xi:g} Å | {report.snr_label(snr)} | " + " | ".join(cells) + " |")
        tot = []
        for key, vals in pooled.items():
            if vals:
                w = np.array([v[2] for v in vals])
                tot += [f"{pct(np.average([v[0] for v in vals], weights=w))} / {pct(np.average([v[1] for v in vals], weights=w))}"]
        out.append("| all | pooled, noisy | " + " | ".join(f" | {t}" for t in tot).strip() + " |")
    print("\n".join(out))


if __name__ == "__main__":
    main()
