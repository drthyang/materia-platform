"""
Checks the benchmark's G(r) engine (engine.py) against diffpy.srreal, an
independent implementation (the PDFgui engine's successor), on the same
structures. Needs diffpy.srreal and diffpy.structure (conda-forge).

1. The local crystal: every Fe displaced the same way (P4mm cell).
2. The average: Fe split over its six sites at 1/6 occupancy (no domains).
3. An explicit atomistic supercell: 24³ cells (27 648 atoms) whose Fe variants
   follow a Poisson plane tessellation with ξ = 5 Å. srreal computes it atom by
   atom; the engine computes it from the box's per-lattice-vector variant
   counts, both without the band limit (the pair sums). This checks that the
   lattice sum is the atomistic G(r). The box's
   same-domain fraction is also compared with exp(−r/ξ), the ensemble the
   benchmark data use.

With the band limit, srreal's and the engine's differ by about 1e-4 of the rms
G at low r, growing toward srreal's rmax, where srreal's own band limit is
approximate; the comparison stops 5 Å short of it.

Usage: python verify_srreal.py <out.json>
"""

from __future__ import annotations

import json
import sys
import time

import numpy as np
from diffpy.srreal.pdfcalculator import PDFCalculator
from diffpy.structure import Atom, Lattice, Structure

import engine

P = {"A": "Ni", "B": "Fe", "a": 2.9, "delta": 0.12, "uA": 0.005, "uB": 0.005}
INST = {"qdamp": 0.03, "qbroad": 0.01}
QMAX = 25.0
RMIN, RMAX, RSTEP = 1.5, 25.0, 0.01
RMAX_BOX = 18.0  # the supercell's range: its lattice vectors must stay inside half the box


def srreal_g(stru: Structure, qmax: float | None, rmax: float = RMAX) -> tuple[np.ndarray, np.ndarray]:
    pc = PDFCalculator()
    pc.setScatteringFactorTableByType("N")
    pc.rmin, pc.rmax, pc.rstep = RMIN, rmax + RSTEP / 2, RSTEP
    pc.qdamp, pc.qbroad = INST["qdamp"], INST["qbroad"]
    if qmax is not None:
        pc.qmax = qmax
    r, g = pc(stru)
    return np.asarray(r), np.asarray(g)


def compare(name: str, r_s, g_s, table, qmax: float | None, pad: float = 12.0, rstat: float | None = None) -> dict:
    """The engine against srreal; statistics up to `rstat` (srreal's own band limit is approximate near its rmax)."""
    g_e = engine.gofr(r_s, table, INST, qmax or 0.0, pad=pad)
    keep = r_s <= (rstat if rstat is not None else r_s[-1])
    r_s, g_s, g_e = r_s[keep], g_s[keep], g_e[keep]
    diff = g_e - g_s
    out = {
        "case": name,
        "qmax": qmax,
        "r_max_compared": float(r_s[-1]),
        "points": int(len(r_s)),
        "rms_srreal": float(np.sqrt(np.mean(g_s**2))),
        "rms_diff": float(np.sqrt(np.mean(diff**2))),
        "max_abs_diff": float(np.max(np.abs(diff))),
        "rel_rms": float(np.sqrt(np.mean(diff**2)) / np.sqrt(np.mean(g_s**2))),
    }
    print(f"{name:<34} qmax={qmax}  rel rms diff {out['rel_rms']:.2e}  max |Δ| {out['max_abs_diff']:.2e}")
    return out


def local_crystal() -> Structure:
    a, d = P["a"], P["delta"] / P["a"]
    s = Structure(lattice=Lattice(a, a, a, 90, 90, 90))
    s.append(Atom("Ni", [0, 0, 0], Uisoequiv=P["uA"]))
    s.append(Atom("Fe", [0.5, 0.5, 0.5 + d], Uisoequiv=P["uB"]))
    return s


def split_average() -> Structure:
    a, d = P["a"], P["delta"] / P["a"]
    s = Structure(lattice=Lattice(a, a, a, 90, 90, 90))
    s.append(Atom("Ni", [0, 0, 0], Uisoequiv=P["uA"]))
    for v in engine.VARIANTS:
        s.append(Atom("Fe", list(np.array([0.5, 0.5, 0.5]) + d * v), Uisoequiv=P["uB"], occupancy=1 / 6))
    return s


def poisson_domains(m: int, a: float, xi: float, rng: np.random.Generator) -> np.ndarray:
    """Domain labels of the Fe sites of an m³ box, from isotropic Poisson planes of line density 1/ξ."""
    L = m * a
    idx = np.stack(np.meshgrid(*(np.arange(m),) * 3, indexing="ij"), axis=-1).reshape(-1, 3)
    x = (idx + 0.5) * a
    centre = np.full(3, L / 2)
    rs = L * np.sqrt(3) / 2
    lam_p = 2 / xi  # planes per unit offset: a segment of length r is cut r/ξ times on average
    n = rng.poisson(lam_p * 2 * rs)
    u = rng.normal(size=(n, 3))
    u /= np.linalg.norm(u, axis=1)[:, None]
    p = (u @ centre) + rng.uniform(-rs, rs, size=n)
    side = (x @ u.T - p[None, :]) > 0
    _, label = np.unique(side, axis=0, return_inverse=True)
    return label.reshape(m, m, m)


def supercell_case(m: int, xi: float, seed: int) -> dict:
    rng = np.random.default_rng(seed)
    a, d = P["a"], P["delta"] / P["a"]
    label = poisson_domains(m, a, xi, rng)
    ndom = int(label.max()) + 1
    variant = rng.integers(0, 6, size=ndom)[label]  # m×m×m
    # The explicit structure, atom by atom.
    s = Structure(lattice=Lattice(m * a, m * a, m * a, 90, 90, 90))
    for i in range(m):
        for j in range(m):
            for k in range(m):
                s.append(Atom("Ni", [i / m, j / m, k / m], Uisoequiv=P["uA"]))
                v = engine.VARIANTS[variant[i, j, k]]
                s.append(Atom("Fe", list((np.array([i, j, k]) + 0.5 + d * v) / m), Uisoequiv=P["uB"]))
    # Per-lattice-vector variant counts on the periodic box.
    rlim = RMAX_BOX + 8
    ijk = engine.lattice_vectors(a, rlim)
    assert np.abs(ijk).max() < m / 2, "box too small for the reach"
    ind = np.stack([(variant == t).astype(float) for t in range(6)])
    Fi = np.fft.fftn(ind, axes=(1, 2, 3))
    corr = np.real(np.fft.ifftn(np.conj(Fi)[:, None] * Fi[None, :], axes=(2, 3, 4))) / m**3  # [i, j, R]
    bb = corr[:, :, ijk[:, 0] % m, ijk[:, 1] % m, ijk[:, 2] % m].transpose(2, 0, 1)
    ab = ind.reshape(6, -1).mean(axis=1)
    table = engine.pair_table_counts(P, ijk, bb, ab, rlim)
    # The box's same-domain fraction against exp(−r/ξ), pairs inside the box (no wrap).
    same, dist = [], []
    for v in ijk:
        if np.any(v < 0) or not np.any(v):
            continue
        sl0 = tuple(slice(0, m - t) for t in v)
        sl1 = tuple(slice(t, m) for t in v)
        same.append((label[sl0] == label[sl1]).mean())
        dist.append(np.linalg.norm(v) * a)
    dist, same = np.array(dist), np.array(same)
    bins = np.arange(2.5, RMAX_BOX + 0.1, 2.5)
    shells = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        sel = (dist >= lo) & (dist < hi)
        if sel.any():
            rc = float(dist[sel].mean())
            shells.append({"r": rc, "same": float(same[sel].mean()), "exp": float(np.exp(-rc / xi))})
    t0 = time.time()
    r_s, g_s = srreal_g(s, None, RMAX_BOX)
    t_sr = time.time() - t0
    # Without the band limit: the pair sums alone, atom by atom against the lattice sum.
    res = compare(f"supercell {m}^3, xi={xi}", r_s, g_s, table, None, pad=6.0)
    res.update({"atoms": len(s), "domains": ndom, "srreal_seconds": round(t_sr, 1), "same_domain_vs_exp": shells})
    # And the ensemble lattice sum against this one box: the box's own sampling noise.
    ens = engine.gofr(r_s, engine.pair_table(P, lambda r: np.exp(-r / xi), rlim), INST, 0.0, pad=6.0)
    res["ensemble_vs_box_rel_rms"] = float(np.sqrt(np.mean((ens - g_s) ** 2)) / np.sqrt(np.mean(g_s**2)))
    print(f"  ensemble exp(-r/xi) vs this box: rel rms {res['ensemble_vs_box_rel_rms']:.2e}; srreal {t_sr:.1f} s; {ndom} domains")
    for sh in shells:
        print(f"  r {sh['r']:.1f}: same-domain {sh['same']:.3f}  exp(-r/xi) {sh['exp']:.3f}")
    return res


def main() -> None:
    out = []
    rlim = RMAX + 20  # past the grid (rmax + the 12 Å pad)
    for qmax in (None, QMAX):
        # With the band limit, compared to 20 Å: srreal's own band limit is approximate near its rmax (25 Å).
        rstat = 20.0 if qmax else None
        r_s, g_s = srreal_g(local_crystal(), qmax)
        out.append(compare("local crystal (P4mm)", r_s, g_s, engine.pair_table(P, lambda r: np.ones_like(r), rlim), qmax, rstat=rstat))
        r_s, g_s = srreal_g(split_average(), qmax)
        out.append(compare("average (Fe split 6 x 1/6)", r_s, g_s, engine.pair_table(P, lambda r: np.zeros_like(r), rlim), qmax, rstat=rstat))
    out.append(supercell_case(24, 5.0, 20261211))
    json.dump({"params": P, "inst": INST, "qmax": QMAX, "r": [RMIN, RMAX, RSTEP], "cases": out}, open(sys.argv[1], "w"), indent=1)


if __name__ == "__main__":
    main()
