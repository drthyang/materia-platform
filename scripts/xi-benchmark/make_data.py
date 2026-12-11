"""
Writes the ξ benchmark's G(r) files: the B2 toy of engine.py with domains of
known ξ, a held Qdamp/Qbroad, Qmax 25 Å⁻¹, and band-limited noise.

For each ξ_true it writes the noise-free G(r) and `draws` noisy copies at each
signal-to-noise level, plus the two limits the domain picture mixes (every
pair local: γ = 1; every pair average: γ = 0). The noise is white in F(Q) up to
Qmax and sine-transformed, so it is correlated over π/Qmax as measured G(r)
noise is; each file carries its exact σ(G) as a third column.

SNR is the rms, over the first 5 Å box, of the full local-minus-average
difference D = G(γ=1) − G(γ=0), over σ(G): the size of the misfit a perfect
average model would leave at low r, in units of the noise.

Deterministic: draw k of (ξ, SNR) uses the seed `seed + 1000·i_ξ + 100·i_snr + k`.

The known-answer test (src/core/workflow/xiBenchmark.test.ts) reads three of
these files, committed in src/core/workflow/fixtures/xi-benchmark/:
limit_local.gr, limit_average.gr and xi10_clean.gr. `--fixture` writes just
those (the defaults give the same bytes as a full run).

Usage: python make_data.py <out-dir> [--xi 5,10,20] [--snr 30,10,3] [--draws 30] [--seed 20261211]
       python make_data.py src/core/workflow/fixtures/xi-benchmark --fixture
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

import engine

CRYSTAL = {"A": "Ni", "B": "Fe", "a": 2.9, "delta": 0.12, "uA": 0.005, "uB": 0.005}
INST = {"qdamp": 0.03, "qbroad": 0.01}
QMAX = 25.0
R_MIN, R_MAX, R_STEP = 1.0, 62.0, 0.01  # the files; the fits use 1.5–60 Å
FIRST_BOX = (1.5, 6.5)
PAD = 12.0


def header(meta: dict) -> str:
    lines = [
        "# MATERIA xi benchmark (synthetic): B2 Ni/Fe toy, Fe displaced by delta along one of six cube directions,",
        "# one variant per domain, domains from a Poisson plane tessellation (gamma = exp(-r/xi)).",
        "# Computed by scripts/xi-benchmark/engine.py (numpy; checked against diffpy.srreal).",
        f"# {json.dumps(meta, separators=(',', ':'))}",
        "[PDF]",
        "mode = neutron",
        f"qmax = {QMAX}",
        f"qdamp = {INST['qdamp']}",
        f"qbroad = {INST['qbroad']}",
        f"rstep = {R_STEP}",
        "#L r G(r) dG(r)",
        "#### start data",
    ]
    return "\n".join(lines) + "\n"


def write(path: Path, r: np.ndarray, g: np.ndarray, sigma: np.ndarray, meta: dict) -> None:
    body = "\n".join(f"{x:.2f} {y:.7f} {s:.7f}" for x, y, s in zip(r, g, sigma))
    path.write_text(header(meta) + body + "\n")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--xi", default="5,10,20")
    ap.add_argument("--snr", default="30,10,3")
    ap.add_argument("--draws", type=int, default=30)
    ap.add_argument("--seed", type=int, default=20261211)
    ap.add_argument("--fixture", action="store_true", help="only the test's three files")
    args = ap.parse_args()
    if args.fixture:
        args.xi, args.snr = "10", ""
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    xis = [float(x) for x in args.xi.split(",")]
    snrs = [float(x) for x in args.snr.split(",")] if args.snr else []

    r = np.round(np.arange(R_MIN, R_MAX + R_STEP / 2, R_STEP), 6)
    rlim = R_MAX + PAD + 8
    g_loc = engine.gofr(r, engine.pair_table(CRYSTAL, lambda x: np.ones_like(x), rlim), INST, QMAX, pad=PAD)
    g_avg = engine.gofr(r, engine.pair_table(CRYSTAL, lambda x: np.zeros_like(x), rlim), INST, QMAX, pad=PAD)
    box = (r >= FIRST_BOX[0] - 1e-9) & (r <= FIRST_BOX[1] + 1e-9)
    d_rms = float(np.sqrt(np.mean((g_loc - g_avg)[box] ** 2)))
    M, unit_sigma = engine.noise_basis(r, QMAX)
    base = {"crystal": CRYSTAL, "inst": INST, "qmax": QMAX, "d_rms_first_box": d_rms}
    zero = np.zeros_like(r)
    write(out / "limit_local.gr", r, g_loc, zero, {**base, "gamma": 1})
    write(out / "limit_average.gr", r, g_avg, zero, {**base, "gamma": 0})

    index = []
    for i, xi in enumerate(xis):
        g = engine.gofr(r, engine.pair_table(CRYSTAL, lambda x, xi=xi: np.exp(-x / xi), rlim), INST, QMAX, pad=PAD)
        name = f"xi{xi:g}_clean.gr"
        # A noise-free file still needs a σ column for the misfit's bars: the SNR-30 level's.
        sigma_ref = unit_sigma * (d_rms / 30) / np.sqrt(np.mean(unit_sigma[box] ** 2))
        write(out / name, r, g, sigma_ref, {**base, "xi": xi, "snr": None, "seed": None})
        index.append({"file": name, "xi": xi, "snr": None, "draw": None})
        for j, snr in enumerate(snrs):
            sigma_g = d_rms / snr  # the target σ(G) over the first box
            scale = sigma_g / np.sqrt(np.mean(unit_sigma[box] ** 2))
            for k in range(args.draws):
                seed = args.seed + 1000 * i + 100 * j + k
                eps = np.random.default_rng(seed).normal(size=M.shape[1])
                noisy = g + scale * (M @ eps)
                name = f"xi{xi:g}_snr{snr:g}_{k:02d}.gr"
                write(out / name, r, noisy, scale * unit_sigma, {**base, "xi": xi, "snr": snr, "seed": seed})
                index.append({"file": name, "xi": xi, "snr": snr, "draw": k})
    if not args.fixture:
        (out / "index.json").write_text(json.dumps({**base, "files": index}, indent=1))
    print(f"wrote {len(index) + 2} files to {out}; rms D over the first box {d_rms:.4f} Å⁻²")


if __name__ == "__main__":
    main()
