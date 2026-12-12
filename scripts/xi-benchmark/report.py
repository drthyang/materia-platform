"""
Summarises the ξ benchmark's runs (run.mjs output) and draws the report's
figures as SVG.

Bias: the median of ξ_read / ξ_true over the draws, with its 16–84 % range.
Coverage: the share of draws whose interval holds ξ_true — the two-phase
fit's Δχ² = 1 and 3.84 intervals (nominal 68 % and 95 %), and the misfit
decay's ξ ± esd (nominal 68 % if the esd were a standard deviation). "truth"
is the two-phase fit given both true curves: its coverage is the interval's
own, with no model error. A draw
with no reading counts as not covered, and the count of those is shown.

Usage: python report.py <shared.json> <parent.json> <verify.json> <data-dir> <out-dir>
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import matplotlib

matplotlib.use("svg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

# The dataviz reference palette, light mode: categorical slots 1–3 and the text inks.
BLUE, ORANGE, AQUA = "#2a78d6", "#eb6834", "#1baf7a"
INK, INK2, GRID = "#0b0b0b", "#52514e", "#e4e3df"
plt.rcParams.update({
    "font.size": 9, "axes.edgecolor": INK2, "axes.labelcolor": INK, "xtick.color": INK2, "ytick.color": INK2,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6, "axes.spines.top": False, "axes.spines.right": False,
    "svg.fonttype": "none", "legend.frameon": False,
})

SNR_ORDER = [None, 30.0, 10.0, 3.0]


def snr_label(s):
    return "noise-free" if s is None else f"SNR {s:g}"


def stats(rows, key):
    """Median and 16–84 % of ξ_read/ξ_true; the share covered; how many gave no reading."""
    ratios, cov68, cov95, none = [], [], [], 0
    for r in rows:
        t = r["xi"]
        if key.startswith("joint:"):
            j = (r.get("joint") or {}).get(key.split(":", 1)[1])
            tp = {"xi": None} if j is None else j
        if key in ("twoPhase", "truth", "truthExact") or key.startswith("joint:"):
            # "truth": the same fit with both true curves, so its interval's coverage has no model error in it;
            # "truthExact": its intervals from the exact profile rather than the module's grid.
            d = r.get("decomposition") or {}
            tp = tp if key.startswith("joint:") else (r["twoPhase"] if key == "twoPhase"
                  else {"xi": d["bothTrue"], **(d["bothTrueInterval"] or {})} if key == "truth"
                  else {"xi": d["bothTrue"], **(d["bothTrueExact"] or {})})
            if tp["xi"] is None:
                none += 1
                cov68.append(False); cov95.append(False)
                continue
            ratios.append(tp["xi"] / t)
            hi = tp["hi"] if tp["hi"] is not None else np.inf
            hi95 = tp["hi95"] if tp["hi95"] is not None else np.inf
            cov68.append(tp["lo"] <= t <= hi)
            cov95.append(tp["lo95"] <= t <= hi95)
        else:
            m = r["misfit"]
            if m["xi"] is None:
                none += 1
                cov68.append(False); cov95.append(False)
                continue
            ratios.append(m["xi"] / t)
            e = m["esd"] if m["esd"] is not None else 0.0
            cov68.append(abs(m["xi"] - t) <= e)
            cov95.append(abs(m["xi"] - t) <= 1.96 * e)
    ratios = np.array(ratios)
    q = np.percentile(ratios, [16, 50, 84]) if len(ratios) else [np.nan] * 3
    return {"n": len(rows), "none": none, "p16": float(q[0]), "median": float(q[1]), "p84": float(q[2]),
            "cov68": float(np.mean(cov68)) if cov68 else np.nan, "cov95": float(np.mean(cov95)) if cov95 else np.nan}


def table(rows_by_wf):
    out = []
    for wf, rows in rows_by_wf.items():
        for xi in sorted({r["xi"] for r in rows}):
            for snr in SNR_ORDER:
                sel = [r for r in rows if r["xi"] == xi and r["snr"] == snr]
                if not sel:
                    continue
                out.append({"workflow": wf, "xi": xi, "snr": snr,
                            "twoPhase": stats(sel, "twoPhase"), "misfit": stats(sel, "misfit"), "truth": stats(sel, "truth"), "truthExact": stats(sel, "truthExact")})
    return out


def fig_recovery(rows_by_wf, path):
    wfs = list(rows_by_wf)
    fig, axes = plt.subplots(len(wfs), 4, figsize=(9.2, 2.35 * len(wfs) + 0.4), sharex=True, sharey=True)
    for i, wf in enumerate(wfs):
        rows = rows_by_wf[wf]
        xis = sorted({r["xi"] for r in rows})
        for j, snr in enumerate(SNR_ORDER):
            ax = axes[i][j]
            ax.plot([3, 25], [3, 25], ls="--", lw=1, color=INK2, zorder=1)
            for key, color, dx, label in (("twoPhase", BLUE, -0.04, "two-phase fit"), ("misfit", ORANGE, 0.04, "misfit decay")):
                med, lo, hi = [], [], []
                for xi in xis:
                    s = stats([r for r in rows if r["xi"] == xi and r["snr"] == snr], key)
                    med.append(s["median"] * xi); lo.append(s["p16"] * xi); hi.append(s["p84"] * xi)
                x = np.array(xis) * (1 + dx)
                ax.errorbar(x, med, yerr=[np.array(med) - lo, np.array(hi) - med], fmt="o", ms=4.5, lw=1.5, capsize=0,
                            color=color, mec="white", mew=1, label=label, zorder=3)
            ax.set_xscale("log"); ax.set_yscale("log")
            ax.set_xticks(xis); ax.set_xticklabels([f"{x:g}" for x in xis])
            ax.set_yticks([2, 5, 10, 20, 40]); ax.set_yticklabels(["2", "5", "10", "20", "40"])
            ax.minorticks_off()
            ax.set_xlim(3.8, 26); ax.set_ylim(1.8, 50)
            if i == 0:
                ax.set_title(snr_label(snr), color=INK, fontsize=9)
            if j == 0:
                ax.set_ylabel(f"{'shared rows' if wf == 'shared' else 'parent average'}\nξ read (Å)")
            if i == len(wfs) - 1:
                ax.set_xlabel("ξ true (Å)")
    axes[0][0].legend(loc="upper left", fontsize=8, handletextpad=0.3)
    axes[0][3].text(22, 24, "read = true", color=INK2, fontsize=7.5, ha="right", va="bottom", rotation=0)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def fig_decomposition(rows, path):
    """Noise-free files: the two-phase ξ with each model refined or true; the misfit decay on the true average."""
    clean = sorted([r for r in rows if r["snr"] is None], key=lambda r: r["xi"])
    labels = [("bothTrue", "true G_avg, true G_loc"), ("trueAverage", "true G_avg, refined G_loc"),
              ("trueLocal", "refined G_avg, true G_loc"), ("bothRefined", "refined G_avg, refined G_loc (main)")]
    fig, ax = plt.subplots(figsize=(6.4, 2.6))
    marks = {5.0: ("o", BLUE, 0.16), 10.0: ("s", ORANGE, 0.0), 20.0: ("D", AQUA, -0.16)}
    for k, (key, _) in enumerate(labels):
        for r in clean:
            v = r["decomposition"][key]
            m, c, dy = marks[r["xi"]]
            ax.plot([v / r["xi"]], [len(labels) - 1 - k + dy], m, color=c, ms=6, mec="white", mew=1,
                    label=f"ξ true {r['xi']:g} Å" if k == 0 else None)
    ax.axvline(1, color=INK2, lw=1, ls="--")
    ax.set_yticks(range(len(labels))); ax.set_yticklabels([l for _, l in labels][::-1])
    ax.set_xlabel("two-phase ξ read / ξ true")
    ax.set_xlim(0, 1.25)
    ax.legend(loc="lower right", fontsize=8, ncols=3, bbox_to_anchor=(1, 1.0), handletextpad=0.2, columnspacing=0.8)
    ax.grid(axis="y", visible=False)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def read_gr(p: Path):
    rows = []
    started = False
    for line in p.read_text().splitlines():
        if line.startswith("#### start data"):
            started = True
            continue
        if started and line.strip():
            rows.append([float(v) for v in line.split()[:2]])
    a = np.array(rows)
    return a[:, 0], a[:, 1]


def fig_d_growth(data_dir: Path, path):
    """∫|D| per 5 Å box against r, D = G(γ=1) − G(γ=0), with the Qdamp envelope: what the misfit decay sees at γ = 1."""
    r, gl = read_gr(data_dir / "limit_local.gr")
    _, ga = read_gr(data_dir / "limit_average.gr")
    d = np.abs(gl - ga)
    dr = r[1] - r[0]
    centres, integ = [], []
    lo = 1.5
    while lo + 5 <= 60 + 1e-9:
        sel = (r >= lo - 1e-9) & (r <= lo + 5 + 1e-9)
        centres.append(r[sel].mean()); integ.append(d[sel].sum() * dr)
        lo += 2.5
    centres, integ = np.array(centres), np.array(integ)
    env = np.exp(-0.5 * (0.03 * centres) ** 2)
    fig, ax = plt.subplots(figsize=(5.6, 2.5))
    ax.plot(centres, integ / integ[0], "-o", color=BLUE, ms=3.5, lw=2, mec="white", mew=0.8, label="∫|D| per box, over the first box's")
    ax.plot(centres, env / env[0], "--", color=INK2, lw=1.2, label="Q_damp envelope E(r)")
    ax.set_xlabel("box centre r (Å)"); ax.set_ylabel("relative to the first box")
    ax.legend(loc="lower left", fontsize=8)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)
    return {"box_centres": centres.tolist(), "integral_rel": (integ / integ[0]).tolist(), "envelope_rel": (env / env[0]).tolist()}


def markdown_tables(summary) -> str:
    """The report's tables: the readings' bias and coverage by workflow, ξ and SNR; then the interval's calibration on the true curves."""
    def pct(v):
        return "—" if v != v else f"{round(100 * v)} %"
    out = []
    for wf in ("shared", "parent"):
        out.append(f"\n**{'Shared rows' if wf == 'shared' else 'Parent average'}**: ξ read / ξ true, median (16–84 % of the draws), and how often each interval holds ξ true\n")
        out.append("| ξ true | noise | two-phase | 1σ covers | 95 % covers | misfit decay | ξ ± esd covers |")
        out.append("| --- | --- | --- | --- | --- | --- | --- |")
        for t in summary["table"]:
            if t["workflow"] != wf:
                continue
            tp, m = t["twoPhase"], t["misfit"]
            clean = t["snr"] is None
            rng = lambda s, d=2: f"{s['median']:.{d}f}" if clean else f"{s['median']:.{d}f} ({s['p16']:.{d}f}–{s['p84']:.{d}f})"
            cov = lambda v: "n/a" if clean else pct(v)
            none = f"; {m['none']} draw gave none" if m["none"] else ""
            out.append(f"| {t['xi']:g} Å | {snr_label(t['snr'])} | {rng(tp)} | {cov(tp['cov68'])} | {cov(tp['cov95'])} | {rng(m)}{none} | {cov(m['cov68'])} |")
    out.append("\n**The interval on the true curves** (G_avg and G_loc the truth, the same 30 draws): ξ read / ξ true, and coverage of the module's intervals and of the same Δχ² intervals found on the exact profile\n")
    out.append("| ξ true | noise | ξ read / ξ true | module 1σ | exact 1σ | module 95 % | exact 95 % |")
    out.append("| --- | --- | --- | --- | --- | --- | --- |")
    for t in summary["table"]:
        if t["workflow"] != "shared" or t["snr"] is None:
            continue
        tr, ex = t["truth"], t["truthExact"]
        out.append(f"| {t['xi']:g} Å | {snr_label(t['snr'])} | {tr['median']:.3f} ({tr['p16']:.3f}–{tr['p84']:.3f}) | {pct(tr['cov68'])} | {pct(ex['cov68'])} | {pct(tr['cov95'])} | {pct(ex['cov95'])} |")
    noisy = [t for t in summary["table"] if t["workflow"] == "shared" and t["snr"] is not None]
    pool = lambda key, c: float(np.mean([t[key][c] for t in noisy]))
    out.append(f"| all | pooled | | {pct(pool('truth', 'cov68'))} | {pct(pool('truthExact', 'cov68'))} | {pct(pool('truth', 'cov95'))} | {pct(pool('truthExact', 'cov95'))} |")
    return "\n".join(out) + "\n"


def main() -> None:
    shared, parent, verify, data_dir, out = sys.argv[1:6]
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    rows_by_wf = {"shared": json.load(open(shared))["rows"], "parent": json.load(open(parent))["rows"]}
    summary = {"table": table(rows_by_wf), "verify": json.load(open(verify))}
    summary["decomposition"] = {wf: [{"xi": r["xi"], **r["decomposition"], "amplitude": r["twoPhase"]["amplitude"], "gate": r["twoPhase"]["gate"],
                                      "avg": r["avg"]["values"], "local": r["local"]["values"], "misfit": r["misfit"]["xi"], "twoPhase": r["twoPhase"]["xi"]}
                                     for r in sorted(rows, key=lambda r: r["xi"]) if r["snr"] is None]
                                for wf, rows in rows_by_wf.items()}
    # Warnings and refusals the readings gave, counted.
    counts = {}
    for wf, rows in rows_by_wf.items():
        c = {}
        for r in rows:
            for key in ("twoPhase", "misfit"):
                for w in r[key]["warnings"] + ([r[key]["issue"]] if r[key]["issue"] else []):
                    stem = f"{key}: " + re.sub(r"\d+(\.\d+)?", "#", w)[:90]
                    c[stem] = c.get(stem, 0) + 1
        counts[wf] = dict(sorted(c.items(), key=lambda kv: -kv[1]))
    summary["messages"] = counts
    summary["seconds"] = {wf: float(sum(r["seconds"] for r in rows)) for wf, rows in rows_by_wf.items()}
    fig_recovery(rows_by_wf, out / "xi-recovery.svg")
    fig_decomposition(rows_by_wf["shared"], out / "xi-decomposition.svg")
    summary["d_growth"] = fig_d_growth(Path(data_dir), out / "xi-misfit-d-growth.svg")
    (out / "summary.json").write_text(json.dumps(summary, indent=1))
    (out / "tables.md").write_text(markdown_tables(summary))
    for t in summary["table"]:
        tp, m, tr = t["twoPhase"], t["misfit"], t["truthExact"]
        print(f"{t['workflow']:<7} ξ {t['xi']:>4g} {snr_label(t['snr']):<10} n={tp['n']:>2}  two-phase {tp['median']:.2f} ({tp['p16']:.2f}–{tp['p84']:.2f}) cov68 {tp['cov68']:.2f} cov95 {tp['cov95']:.2f} none {tp['none']}"
              f" | misfit {m['median']:.2f} ({m['p16']:.2f}–{m['p84']:.2f}) cov68 {m['cov68']:.2f} none {m['none']}"
              f" | truth {tr['median']:.3f} ({tr['p16']:.3f}–{tr['p84']:.3f}) cov68 {tr['cov68']:.2f} cov95 {tr['cov95']:.2f}")


if __name__ == "__main__":
    main()
