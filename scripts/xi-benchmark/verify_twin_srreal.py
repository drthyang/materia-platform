"""
Checks the twin-laminate toy (twin.py) against diffpy.srreal, and measures
how well the domain picture describes it. Needs diffpy.srreal and
diffpy.structure (conda-forge).

1. The local crystal: one variant everywhere, the Pmmm cell a(1+e), a(1−e), a.
   Also, engine only: F₁ (a rotation of U₁) against U₁, which must agree to
   round-off, and the first-order F₁ = I + ε₁ + Ω against U₁, which does not.
2. The average: the undistorted parent (cubic B2).
3. Explicit periodic boxes of the laminate, atom by atom: 24³ parent cells
   (27 648 atoms), the gap sequence cyclic over the box's 24 (110) planes
   along n, the box vectors deformed by the period's F_eff. srreal computes
   each box; the engine computes it from that box's own per-|m| k-statistics.
   Both without the band limit (the pair sums), to 18 Å, under half the box.
   The ensemble lattice sum is then compared with the box (the box's
   sampling), and the box's same-layer fraction with the ensemble's and γ_lam.
4. The domain picture: the true laminate G(r) (Qmax 25, the data's grid)
   against G_avg + γ(r)·(G_loc − G_avg) with γ = γ_lam, with the discrete
   same-layer fraction, and against the pair-by-pair mixture (a pair with no
   wall between its sites local, any other the parent's). Differences are
   given as the rms over rms(G_loc − G_avg) in r ranges.

Usage: python verify_twin_srreal.py <out.json> [--no-box]
"""

from __future__ import annotations

import json
import sys
import time

import numpy as np
from diffpy.structure import Atom, Lattice, Structure

import engine
import twin
from verify_srreal import INST, QMAX, RMIN, RMAX, RSTEP, srreal_g, compare

P = {"A": "Ni", "B": "Fe", "a": 2.9, "uA": 0.005, "uB": 0.005}
E = 0.005
RMAX_BOX = 18.0
RANGES = [(1.5, 6.5), (6.5, 15.0), (15.0, 30.0), (30.0, 60.0)]


def b2_cell(base: np.ndarray) -> Structure:
    s = Structure(lattice=Lattice(base=base))
    s.append(Atom("Ni", [0, 0, 0], Uisoequiv=P["uA"]))
    s.append(Atom("Fe", [0.5, 0.5, 0.5], Uisoequiv=P["uB"]))
    return s


def markov_gaps(N: int, pw: float, rng: np.random.Generator) -> np.ndarray:
    """N gap variants (1 = variant 1) from the stationary symmetric chain; read cyclically by the box."""
    c = np.empty(N, dtype=int)
    c[0] = rng.integers(0, 2)
    for s in range(1, N):
        c[s] = 1 - c[s - 1] if rng.random() < pw else c[s - 1]
    return c


def box_case(m: int, ell: float, e: float, seed: int) -> dict:
    a = P["a"]
    h = a / np.sqrt(2)
    pw = h / ell
    F1, F2 = twin.twin_F(e)
    g = (F1 - F2) @ twin.N_WALL  # F₁ − F₂ = g⊗n
    rng = np.random.default_rng(seed)
    N = m  # the plane index i + j (+1 for Fe) is periodic with period m over an m³ box
    c = markov_gaps(N, pw, rng)
    walls = int(np.sum(c != np.roll(c, 1)))  # cyclic: always even
    Kc = np.concatenate([[0], np.cumsum(c)])  # Kc[s]: variant-1 gaps among gaps 0..s−1
    KT = int(Kc[N])

    def K(s):
        s = np.asarray(s)
        return (s // N) * KT + Kc[s % N]

    # φ(x) = F₂x + g·h·K(s) for a site on plane s: continuous, F_eff on each span.
    T = np.diag([m * a, m * a, m * a])
    fT = KT / N
    A = T @ (F2 + fT * (F1 - F2)).T  # rows: φ(x + T_i) − φ(x) = F_eff(f_T)·T_i (T₃ lies in the walls)
    ijk = np.stack(np.meshgrid(*(np.arange(m),) * 3, indexing="ij"), axis=-1).reshape(-1, 3)
    x_ni, s_ni = ijk * a, ijk[:, 0] + ijk[:, 1]
    x_fe, s_fe = (ijk + 0.5) * a, ijk[:, 0] + ijk[:, 1] + 1
    Ainv = np.linalg.inv(A)
    phi = lambda x, sp: x @ F2.T + h * K(sp)[:, None] * g[None, :]
    # φ is affine with the gap's own F inside each gap: a Ni and its +a·x̂ neighbour (one plane on) are F_c·a·x̂ apart.
    step = phi(x_ni + [a, 0, 0], s_ni + 1) - phi(x_ni, s_ni)
    want = np.where((c[s_ni % N] == 1)[:, None], F1 @ [a, 0, 0], F2 @ [a, 0, 0])
    assert np.abs(step - want).max() < 1e-12, "φ is not F₁ or F₂ inside a gap"
    s = Structure(lattice=Lattice(base=A))
    for x, sp, el, u in ((x_ni, s_ni, "Ni", P["uA"]), (x_fe, s_fe, "Fe", P["uB"])):
        y = phi(x, sp)
        frac = (y @ Ainv) % 1.0
        for f in frac:
            s.append(Atom(el, f, Uisoequiv=u))
    # The box's own P(k | M): over the N starting planes, k variant-1 gaps among the next M.
    rlim = RMAX_BOX + 8
    starts = np.arange(N)

    def pk_box(M: int) -> np.ndarray:
        k = K(starts + M) - K(starts)
        return np.bincount(k, minlength=M + 1) / N

    lv = engine.lattice_vectors(a, rlim)
    assert np.abs(lv).max() < m / 2 and np.abs(lv[:, 0] + lv[:, 1] + 1).max() < N, "box too small for the reach"
    table = twin.pair_table_laminate({**P, "vol_ratio": float(np.linalg.det(F1))}, F1, F2, pk_box, rlim)
    t0 = time.time()
    r_s, g_s = srreal_g(s, None, RMAX_BOX)
    t_sr = time.time() - t0
    res = compare(f"laminate box {m}^3, l={ell}, e={e}", r_s, g_s, table, None, pad=6.0)
    ens = engine.gofr(r_s, twin.pair_table_twin(P, e, ell, rlim), INST, 0.0, pad=6.0)
    res["ensemble_vs_box_rel_rms"] = float(np.sqrt(np.mean((ens - g_s) ** 2)) / np.sqrt(np.mean(g_s**2)))
    # The same comparison over the part that carries the laminate: rms(ensemble − box) over rms(G_loc − G_avg).
    gl = engine.gofr(r_s, twin.pair_table_crystal(P, F1, rlim), INST, 0.0, pad=6.0)
    ga = engine.gofr(r_s, twin.pair_table_crystal(P, np.eye(3), rlim), INST, 0.0, pad=6.0)
    res["ensemble_vs_box_over_rms_D"] = float(np.sqrt(np.mean((ens - g_s) ** 2)) / np.sqrt(np.mean((gl - ga) ** 2)))
    # Same-layer fraction per gap count M: the box's (no wall on the M − 1 planes between) and the ensemble's (1 − p)^(M−1).
    same = []
    for M in range(1, 9):
        runs = np.array([np.all(c[(st + np.arange(M)) % N] == c[st % N]) for st in starts])
        same.append({"M": M, "box": float(runs.mean()), "ensemble": float((1 - pw) ** (M - 1))})
    res.update({
        "atoms": len(s), "planes": N, "walls": walls, "variant1_share": fT, "gap_sequence": "".join(map(str, c)),
        "srreal_seconds": round(t_sr, 1), "same_layer_per_M": same,
    })
    print(f"  {walls} walls, variant-1 share {fT:.3f}; ensemble vs this box: rel rms {res['ensemble_vs_box_rel_rms']:.2e} "
          f"({res['ensemble_vs_box_over_rms_D']:.2f} of rms D); srreal {t_sr:.1f} s")
    return res


def decomposition(e: float, ells, exact: bool = True) -> list[dict]:
    """The domain picture against the true laminate, on the data's grid with the band limit."""
    r = np.round(np.arange(1.0, 62.0 + 0.005, 0.01), 6)
    rlim, pad = 82.0, 12.0
    F1, _ = twin.twin_F(e, exact)
    gl = engine.gofr(r, twin.pair_table_crystal(P, F1, rlim), INST, QMAX, pad=pad)
    ga = engine.gofr(r, twin.pair_table_crystal(P, np.eye(3), rlim), INST, QMAX, pad=pad)
    D = gl - ga
    out = []
    for ell in ells:
        gt = engine.gofr(r, twin.pair_table_twin(P, e, ell, rlim, exact), INST, QMAX, pad=pad)
        gm = engine.gofr(r, twin.pair_table_mixture(P, e, ell, rlim, exact), INST, QMAX, pad=pad)
        bins = np.arange(0.0, 80.0 + 0.25, 0.25)
        sl = twin.same_layer_fraction(P["a"], ell, rlim, bins)
        rc = np.array([x["r"] for x in sl]); gd = np.array([x["same_layer"] for x in sl])
        gam_disc = np.interp(r, rc, gd)
        models = {
            "gamma_lam": ga + twin.gamma_lam(r, ell) * D,
            "gamma_discrete": ga + gam_disc * D,
            "pair_mixture": gm,
            "average_only": ga,
        }
        row = {"e": e, "ell": ell, "exact_rotation": exact, "ranges": []}
        for lo, hi in RANGES:
            sel = (r >= lo - 1e-9) & (r <= hi + 1e-9)
            dn = np.sqrt(np.mean(D[sel] ** 2))
            item = {"r": [lo, hi], "rms_D": float(dn)}
            for k, gmod in models.items():
                item[k] = float(np.sqrt(np.mean((gt[sel] - gmod[sel]) ** 2)) / dn)
            row["ranges"].append(item)
            print(f"  e={e} l={ell:>4} r {lo:>4}-{hi:<4}: |true − model| / rms D   γ_lam {item['gamma_lam']:.3f}  γ_disc {item['gamma_discrete']:.3f}"
                  f"  pair mix {item['pair_mixture']:.3f}  avg only {item['average_only']:.3f}")
        # γ: discrete same-layer fraction against γ_lam, at a few r.
        row["gamma"] = [x for x in sl if any(abs(x["r"] - q) < 0.13 for q in (2.5, 4.1, 5.0, 7.5, 10.0, 15.0, 20.0, 30.0, 45.0, 60.0))]
        if exact:
            gt_lin = engine.gofr(r, twin.pair_table_twin(P, e, ell, rlim, exact=False), INST, QMAX, pad=pad)
            row["exact_vs_first_order_over_rms_D"] = float(np.sqrt(np.mean((gt - gt_lin) ** 2)) / np.sqrt(np.mean(D**2)))
        out.append(row)
    return out


def gamma_table(ells) -> list[dict]:
    """The discrete same-layer fraction (1 − p)^(|m|−1), lattice-sum weighted per 1 Å bin, against γ_lam."""
    out = []
    bins = np.arange(1.5, 61.6, 1.0)
    for ell in ells:
        sl = twin.same_layer_fraction(P["a"], ell, 70.0, bins)
        diff = np.array([x["same_layer"] - x["gamma_lam"] for x in sl])
        rr = np.array([x["r"] for x in sl])
        summary = {"ell": ell, "max_abs_diff": float(np.abs(diff).max()), "rms_diff": float(np.sqrt(np.mean(diff**2))),
                   "rms_diff_r_gt_10": float(np.sqrt(np.mean(diff[rr > 10] ** 2))), "bins": sl}
        print(f"γ l={ell}: discrete − γ_lam max |Δ| {summary['max_abs_diff']:.3f}, rms {summary['rms_diff']:.3f} (r > 10 Å: {summary['rms_diff_r_gt_10']:.3f})")
        for x in sl:
            if any(abs(x["r"] - q) < 0.5 for q in (2.0, 3.0, 5.0, 8.0, 12.0, 20.0, 40.0, 60.0)):
                print(f"   r {x['r']:6.2f}: discrete {x['same_layer']:.3f}  γ_lam {x['gamma_lam']:.3f}")
        out.append(summary)
    return out


def main() -> None:
    out: dict = {"params": P, "e": E, "inst": INST, "qmax": QMAX, "r": [RMIN, RMAX, RSTEP]}
    checks = {}
    for e in (0.005, 0.01):
        for exact in (True, False):
            F1, F2 = twin.twin_F(e, exact)
            checks[f"e={e},{'exact' if exact else 'first-order'}"] = twin.rank_one_check(F1, F2)
    out["rank_one"] = checks
    for k, v in checks.items():
        print(f"rank one {k}: singular values {v['singular_values'][1]:.1e}, {v['singular_values'][2]:.1e}; "
              f"|F1−F2 − g⊗n| {v['residual_g_outer_n']:.1e}; |(F1+F2)/2 − I| {v['mean_F_minus_I']:.1e}")
    a, rlim = P["a"], RMAX + 20
    cases = []
    F1, _ = twin.twin_F(E)
    U1 = np.diag([1 + E, 1 - E, 1.0])
    for qmax in (None, QMAX):
        rstat = 20.0 if qmax else None
        r_s, g_s = srreal_g(b2_cell(a * U1), qmax)
        cases.append(compare(f"local crystal (Pmmm, e={E})", r_s, g_s, twin.pair_table_crystal(P, F1, rlim), qmax, rstat=rstat))
        r_s, g_s = srreal_g(b2_cell(a * np.eye(3)), qmax)
        cases.append(compare("average (parent B2)", r_s, g_s, twin.pair_table_crystal(P, np.eye(3), rlim), qmax, rstat=rstat))
    # Rotation: engine with F₁ against engine with U₁; and the first-order F₁ against U₁.
    r = np.arange(RMIN, RMAX + RSTEP / 2, RSTEP)
    rot = {}
    for e in (0.005, 0.01):
        U = np.diag([1 + e, 1 - e, 1.0])
        gU = engine.gofr(r, twin.pair_table_crystal(P, U, rlim), INST, 0.0)
        gP = engine.gofr(r, twin.pair_table_crystal(P, np.eye(3), rlim), INST, 0.0)
        dn = np.sqrt(np.mean((gU - gP) ** 2))
        for exact in (True, False):
            F, _ = twin.twin_F(e, exact)
            gF = engine.gofr(r, twin.pair_table_crystal(P, F, rlim), INST, 0.0)
            key = f"e={e},{'exact' if exact else 'first-order'}"
            rot[key] = {"rel_rms_vs_U1": float(np.sqrt(np.mean((gF - gU) ** 2)) / np.sqrt(np.mean(gU**2))),
                        "over_rms_D": float(np.sqrt(np.mean((gF - gU) ** 2)) / dn)}
            print(f"F1 vs U1 ({key}): rel rms {rot[key]['rel_rms_vs_U1']:.1e}, {rot[key]['over_rms_D']:.1e} of rms(G_loc − G_avg)")
    out["F1_vs_U1"] = rot
    out["gamma"] = gamma_table((5.0, 10.0, 20.0))
    if "--no-box" not in sys.argv:
        cases.append(box_case(24, 5.0, E, 20261211))
        cases.append(box_case(24, 10.0, 0.01, 20261212))
    out["cases"] = cases
    out["decomposition"] = decomposition(E, (5.0, 10.0, 20.0)) + decomposition(0.01, (5.0, 10.0, 20.0))
    json.dump(out, open(sys.argv[1], "w"), indent=1)


if __name__ == "__main__":
    main()
