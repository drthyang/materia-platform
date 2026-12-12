"""
Writes the ξ benchmark's twin-laminate G(r) files (twin.py): the B2 crystal
with an orthorhombic strain e in two coherent twin variants, (110) walls on
atomic planes, layers ℓ thick on average; Qdamp/Qbroad held, Qmax 25 Å⁻¹, and
the same band-limited noise, grid and header format as make_data.py.

For each ℓ it writes the noise-free G(r) and `draws` noisy copies at each
signal-to-noise level, plus the two limits: limit_local.gr (one variant
everywhere, the Pmmm cell a(1+e), a(1−e), a) and limit_average.gr (the
undistorted parent). SNR is make_data.py's: the rms over the first box
1.5–6.5 Å of D = G_local − G_average, over σ(G).

Deterministic: draw k of (ℓ, SNR) uses the seed `seed + 1000·i_ℓ + 100·i_snr + k`.

The known-answer test (src/core/workflow/xiBenchmark.test.ts) reads three of
these files, committed in src/core/workflow/fixtures/xi-benchmark-twin/:
limit_local.gr, limit_average.gr and ell10_clean.gr. `--fixture` writes just
those (the defaults give the same bytes as a full run).

Usage: python make_twin_data.py <out-dir> [--ell 5,10,20] [--snr 30,10,3] [--draws 30]
                                [--e 0.005] [--seed 20261212] [--first-order]
       python make_twin_data.py src/core/workflow/fixtures/xi-benchmark-twin --fixture
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

import engine
import twin
from make_data import INST, QMAX, R_MIN, R_MAX, R_STEP, FIRST_BOX, PAD

CRYSTAL = {"A": "Ni", "B": "Fe", "a": 2.9, "uA": 0.005, "uB": 0.005}


def header(meta: dict) -> str:
    lines = [
        "# MATERIA xi benchmark (synthetic): B2 Ni/Fe toy, coherent twin laminate of two orthorhombic variants",
        "# diag(1+e, 1-e, 1) / diag(1-e, 1+e, 1), (110) walls on atomic planes, Markov layers of mean thickness ell.",
        "# Computed by scripts/xi-benchmark/twin.py with engine.py (numpy; checked against diffpy.srreal).",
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
    ap.add_argument("--ell", default="5,10,20")
    ap.add_argument("--snr", default="30,10,3")
    ap.add_argument("--draws", type=int, default=30)
    ap.add_argument("--e", type=float, default=0.005)
    ap.add_argument("--seed", type=int, default=20261212)
    ap.add_argument("--first-order", action="store_true", help="F₁ = I + ε₁ + Ω instead of the exact rotation of U₁")
    ap.add_argument("--fixture", action="store_true", help="only the test's three files")
    args = ap.parse_args()
    if args.fixture:
        args.ell, args.snr = "10", ""
    t0 = time.time()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    ells = [float(x) for x in args.ell.split(",")]
    snrs = [float(x) for x in args.snr.split(",")] if args.snr else []
    exact = not args.first_order

    r = np.round(np.arange(R_MIN, R_MAX + R_STEP / 2, R_STEP), 6)
    rlim = R_MAX + PAD + 8
    F1, F2 = twin.twin_F(args.e, exact)
    # The local limit is the variant itself; with the first-order F₁ that cell is slightly monoclinic (twin.py).
    g_loc = engine.gofr(r, twin.pair_table_crystal(CRYSTAL, F1, rlim), INST, QMAX, pad=PAD)
    g_avg = engine.gofr(r, twin.pair_table_crystal(CRYSTAL, np.eye(3), rlim), INST, QMAX, pad=PAD)
    box = (r >= FIRST_BOX[0] - 1e-9) & (r <= FIRST_BOX[1] + 1e-9)
    d_rms = float(np.sqrt(np.mean((g_loc - g_avg)[box] ** 2)))
    M, unit_sigma = engine.noise_basis(r, QMAX)
    crystal = {**CRYSTAL, "e": args.e, "wall_normal": [1, 1, 0], "rotation": "exact" if exact else "first-order"}
    base = {"toy": "twin", "crystal": crystal, "inst": INST, "qmax": QMAX, "d_rms_first_box": d_rms}
    zero = np.zeros_like(r)
    write(out / "limit_local.gr", r, g_loc, zero, {**base, "limit": "local", "cell": [CRYSTAL["a"] * (1 + args.e), CRYSTAL["a"] * (1 - args.e), CRYSTAL["a"]]})
    write(out / "limit_average.gr", r, g_avg, zero, {**base, "limit": "average", "cell": [CRYSTAL["a"]] * 3})

    index = []
    for i, ell in enumerate(ells):
        g = engine.gofr(r, twin.pair_table_twin(CRYSTAL, args.e, ell, rlim, exact), INST, QMAX, pad=PAD)
        name = f"ell{ell:g}_clean.gr"
        # A noise-free file still needs a σ column for the misfit's bars: the SNR-30 level's.
        sigma_ref = unit_sigma * (d_rms / 30) / np.sqrt(np.mean(unit_sigma[box] ** 2))
        write(out / name, r, g, sigma_ref, {**base, "xi": ell, "ell": ell, "snr": None, "seed": None})
        index.append({"file": name, "xi": ell, "snr": None, "draw": None, "toy": "twin"})
        for j, snr in enumerate(snrs):
            sigma_g = d_rms / snr  # the target σ(G) over the first box
            scale = sigma_g / np.sqrt(np.mean(unit_sigma[box] ** 2))
            for k in range(args.draws):
                seed = args.seed + 1000 * i + 100 * j + k
                eps = np.random.default_rng(seed).normal(size=M.shape[1])
                noisy = g + scale * (M @ eps)
                name = f"ell{ell:g}_snr{snr:g}_{k:02d}.gr"
                write(out / name, r, noisy, scale * unit_sigma, {**base, "xi": ell, "ell": ell, "snr": snr, "seed": seed})
                index.append({"file": name, "xi": ell, "snr": snr, "draw": k, "toy": "twin"})
    if not args.fixture:
        (out / "index.json").write_text(json.dumps({**base, "files": index}, indent=1))
    print(f"wrote {len(index) + 2} files to {out} in {time.time() - t0:.1f} s; rms D over the first box {d_rms:.4f} Å⁻²")


if __name__ == "__main__":
    main()
