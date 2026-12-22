"""
The twin laminate's readings scored against its own crossover. The two-phase
fit's ξ and the misfit decay's ξ are both 1/e lengths; the laminate's γ is
γ_lam(r) = (1 − e^(−r/ℓ))/(r/ℓ), which is not an exponential. So each reading
is set beside:
  - r_e(γ_lam): where γ_lam falls to 1/e, 2.494 ℓ;
  - r_e(discrete): where the toy's own same-layer fraction (walls on atomic
    planes, twin.same_layer_fraction) falls to 1/e;
  - the two-phase fit (exp form) on the true G_avg and G_loc (the
    decomposition's "both true"): what the exp form reads with perfect models.
Medians (16–84 %) over the draws.

Usage: python twin_table.py <results.json> <out.json> [<figure.svg>]
"""

from __future__ import annotations

import json
import sys

import numpy as np
from scipy.optimize import brentq

import report
import twin

A = 2.9


def r_e_lam(ell: float) -> float:
    return brentq(lambda r: float(twin.gamma_lam(r, ell)) - np.exp(-1), 1e-6 * ell, 50 * ell)


def r_e_discrete(ell: float) -> float:
    bins = np.arange(1.0, 30 * ell + 3, 0.5)
    pts = twin.same_layer_fraction(A, ell, float(bins[-1]) + 2, bins)
    r = np.array([p["r"] for p in pts])
    g = np.array([p["same_layer"] for p in pts])
    k = int(np.argmax(g < np.exp(-1)))
    return float(np.interp(np.exp(-1), [g[k], g[k - 1]], [r[k], r[k - 1]]))


def q(v):
    v = np.array([x for x in v if x is not None and np.isfinite(x)])
    if len(v) == 0:
        return None
    return {"median": float(np.median(v)), "p16": float(np.percentile(v, 16)), "p84": float(np.percentile(v, 84)), "n": int(len(v))}


def main() -> None:
    rows = json.load(open(sys.argv[1]))["rows"]
    out = []
    lines = ["| ℓ | r_e(γ_lam) | r_e(discrete) | noise | two-phase ξ | misfit ξ | two-phase, true curves | two-phase a | local a/b − 1 |",
             "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for ell in sorted({r["xi"] for r in rows}):
        rl, rd = r_e_lam(ell), r_e_discrete(ell)
        for snr in report.SNR_ORDER:
            sel = [r for r in rows if r["xi"] == ell and r["snr"] == snr]
            if not sel:
                continue
            two = q([r["twoPhase"]["xi"] for r in sel])
            mis = q([r["misfit"]["xi"] for r in sel])
            tru = q([(r.get("decomposition") or {}).get("bothTrue") for r in sel])
            amp = q([r["twoPhase"]["amplitude"] for r in sel])
            split = q([r["local"]["values"]["cell_a"] / r["local"]["values"]["cell_b"] - 1 for r in sel])
            fmt = lambda s, d=2: "—" if s is None else (f"{s['median']:.{d}f}" if snr is None else f"{s['median']:.{d}f} ({s['p16']:.{d}f}–{s['p84']:.{d}f})")
            lines.append(f"| {ell:g} Å | {rl:.1f} Å | {rd:.1f} Å | {report.snr_label(snr)} | {fmt(two)} | {fmt(mis)} | {fmt(tru)} | {fmt(amp)} | {fmt(split, 4)} |")
            out.append({"ell": ell, "snr": snr, "r_e_lam": rl, "r_e_discrete": rd, "twoPhase": two, "misfit": mis, "bothTrue": tru, "amplitude": amp, "localSplit": split, "n": len(sel)})
    json.dump(out, open(sys.argv[2], "w"), indent=1)
    print("\n".join(lines))
    if len(sys.argv) > 3:
        figure(out, sys.argv[3])


def figure(out, path) -> None:
    """ξ read against ℓ at SNR 10 (16–84 % bars), beside the 1/e lengths of γ_lam and of the toy's same-layer fraction."""
    import matplotlib

    matplotlib.use("svg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({"font.size": 9, "axes.edgecolor": report.INK2, "axes.labelcolor": report.INK, "xtick.color": report.INK2,
                         "ytick.color": report.INK2, "axes.grid": True, "grid.color": report.GRID, "grid.linewidth": 0.6,
                         "axes.spines.top": False, "axes.spines.right": False, "svg.fonttype": "none", "legend.frameon": False})
    rows = [o for o in out if o["snr"] == 10.0]
    ells = np.array([o["ell"] for o in rows])
    fig, ax = plt.subplots(figsize=(5.8, 3.4))
    grid = np.linspace(4, 25, 50)
    ax.plot(grid, [r_e_lam(x) for x in grid], "--", color=report.INK2, lw=1.2, label="1/e length of γ_lam")
    ax.plot(ells, [o["r_e_discrete"] for o in rows], ":", color=report.INK2, lw=1.2, label="1/e length of the toy's same-layer fraction")
    for key, color, mark, label, dx in (("twoPhase", report.BLUE, "o", "two-phase fit (main)", 0.97), ("misfit", report.ORANGE, "s", "misfit decay (main)", 1.0), ("bothTrue", report.AQUA, "D", "two-phase fit on the true curves", 1.03)):
        pts = [(o["ell"], o[key]) for o in rows if o[key] is not None]
        x = np.array([p[0] for p in pts]) * dx
        med = np.array([p[1]["median"] for p in pts])
        lo = med - np.array([p[1]["p16"] for p in pts])
        hi = np.array([p[1]["p84"] for p in pts]) - med
        ax.errorbar(x, med, yerr=[lo, hi], fmt=mark, ms=5, lw=1.5, capsize=0, color=color, mec="white", mew=1, label=label, zorder=3)
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.set_xticks([5, 10, 20]); ax.set_xticklabels(["5", "10", "20"])
    ax.set_yticks([2, 5, 10, 20, 50, 100]); ax.set_yticklabels(["2", "5", "10", "20", "50", "100"])
    ax.minorticks_off()
    ax.set_xlabel("mean layer thickness ℓ (Å)"); ax.set_ylabel("length (Å)")
    ax.legend(loc="lower right", fontsize=7.5)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


if __name__ == "__main__":
    main()
