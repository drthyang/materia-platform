"""
A second toy for the ξ benchmark: a coherent twin laminate of a B2 crystal.
numpy only; the G(r) conventions, the band limit and the noise are engine.py's.

The crystal is B2 (CsCl-type): Ni on the cube corner, Fe at the body centre,
cubic a, no Fe off-centring. The local distortion is an orthorhombic strain in
two twin variants, U₁ = diag(1+e, 1−e, 1) and U₂ = diag(1−e, 1+e, 1). The twin
walls are (110) planes, normal n = (1,1,0)/√2.

Coherence. The two variants meet on a wall without a gap when their
deformation gradients differ by a rank-one matrix with the wall's normal:
F₁ − F₂ = g⊗n. To first order in e this is F₁ = I + ε₁ + Ω, F₂ = I + ε₂ − Ω,
with ε₁ = diag(e, −e, 0) = −ε₂ and Ω = [[0, e, 0], [−e, 0, 0], [0, 0, 0]]. Those
F's are exactly rank-one compatible, but I + ε₁ + Ω is not exactly a rotation
of U₁: its metric FᵀF has an xy entry 2e², so the cell it makes is monoclinic
(γ off 90° by ~2e²) and not the Pmmm cell the page refines. The default here
is the exact form: F₁ = R(θ)U₁, F₂ = R(−θ)U₂, with R(θ) a rotation about z and
θ the angle that takes U₁t and U₂t onto each other (t = (1,−1,0)/√2, the
in-wall direction both variants must stretch alike; z is unchanged by both).
Then F₁ − F₂ is rank one with normal n to round-off, F₁ is a rotation of U₁,
and θ = −e + O(e³). The price is that (F₁ + F₂)/2 differs from I by O(e²):
a laminate of equal parts is not exactly the parent cell. `twin_F(e, exact=False)`
gives the first-order form.

The deformation φ is piecewise affine and continuous across the walls. Both
Ni and Fe sit on (110) planes spaced h = a/√2, and the walls sit on atomic
planes, so each gap between two consecutive planes belongs to one variant.
For a pair whose parent separation v spans m = n·v/h gaps (an integer), the
deformed separation is F_eff·v with F_eff = F₂ + f·(F₁ − F₂), f = k/|m| the
share of those gaps in variant 1. For m = 0 the pair lies in one plane and
F₁v = F₂v.

The layer sequence is a stationary, symmetric two-state Markov chain over the
gaps: consecutive gaps differ (a wall on the plane between them) with
probability p = h/ℓ, so a layer is ℓ thick on average. What a powder sees is
the ensemble, so the pair list is exact from P(k | m), the chance that k of m
consecutive gaps are variant 1 (dynamic programming, the first gap variant 1
or 2 with ½ each). `pair_table_twin` builds it; `pair_table_laminate` takes
any per-|m| distribution (one explicit box's, for the srreal check).

Two sites whose parent separation spans m gaps lie in one layer (no wall on
the m − 1 planes strictly between them) with probability (1 − p)^(m−1); for a
continuous laminate of random orientation the analogue is
γ_lam(r) = (1 − e^(−r/ℓ))/(r/ℓ). `same_layer_fraction` gives the discrete one
per r, as the lattice sum weights it.
"""

from __future__ import annotations

import numpy as np

import engine

N_WALL = np.array([1.0, 1.0, 0.0]) / np.sqrt(2)
TAU = np.array([0.5, 0.5, 0.5])


def _rot_z(t: float) -> np.ndarray:
    c, s = np.cos(t), np.sin(t)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def twin_F(e: float, exact: bool = True) -> tuple[np.ndarray, np.ndarray]:
    """The two variants' deformation gradients, F₁ − F₂ = g⊗n (see the module text)."""
    if not exact:
        eps = np.diag([e, -e, 0.0])
        om = np.array([[0.0, e, 0.0], [-e, 0.0, 0.0], [0.0, 0.0, 0.0]])
        return np.eye(3) + eps + om, np.eye(3) - eps - om
    U1, U2 = np.diag([1 + e, 1 - e, 1.0]), np.diag([1 - e, 1 + e, 1.0])
    t = np.array([1.0, -1.0, 0.0]) / np.sqrt(2)
    a1, a2 = U1 @ t, U2 @ t
    theta = 0.5 * (np.arctan2(a2[1], a2[0]) - np.arctan2(a1[1], a1[0]))
    return _rot_z(theta) @ U1, _rot_z(-theta) @ U2


def rank_one_check(F1: np.ndarray, F2: np.ndarray) -> dict:
    """How far F₁ − F₂ is from g⊗n: its singular values, and |(F₁ − F₂)t| for the two in-wall directions."""
    G = F1 - F2
    sv = np.linalg.svd(G, compute_uv=False)
    g = G @ N_WALL
    t1, t2 = np.array([1.0, -1.0, 0.0]) / np.sqrt(2), np.array([0.0, 0.0, 1.0])
    return {
        "singular_values": sv.tolist(),
        "residual_g_outer_n": float(np.abs(G - np.outer(g, N_WALL)).max()),
        "in_wall_mismatch": float(max(np.linalg.norm(G @ t1), np.linalg.norm(G @ t2))),
        "g": g.tolist(),
        "mean_F_minus_I": float(np.abs(0.5 * (F1 + F2) - np.eye(3)).max()),
    }


def markov_k_distribution(M: int, p: float) -> np.ndarray:
    """
    P(k | M): the chance that k of M consecutive gaps are variant 1, for the
    stationary symmetric two-state chain with switch probability p. Exact,
    by dynamic programming over (variant of the last gap, count so far).
    """
    if M == 0:
        return np.ones(1)
    # q1[k]: probability that the gaps so far hold k of variant 1 and the last is variant 1; q2 likewise.
    q1 = np.zeros(M + 1); q2 = np.zeros(M + 1)
    q1[1], q2[0] = 0.5, 0.5
    for _ in range(M - 1):
        n1 = np.zeros(M + 1); n2 = np.zeros(M + 1)
        n1[1:] = (1 - p) * q1[:-1] + p * q2[:-1]  # next gap variant 1: k grows by one
        n2[:] = p * q1 + (1 - p) * q2
        q1, q2 = n1, n2
    return q1 + q2


def _vectors(a: float, rlim: float):
    """Parent separation vectors (Å) and their gap counts m: Ni–Ni and Fe–Fe at R ≠ 0, Ni→Fe at R + τ."""
    ijk = engine.lattice_vectors(a, rlim)
    R = ijk[np.any(ijk != 0, axis=1)]
    m_R = R[:, 0] + R[:, 1]           # n·R / h
    m_T = ijk[:, 0] + ijk[:, 1] + 1   # n·(R + τ) / h
    return R * a, m_R, (ijk + TAU) * a, m_T


def pair_table_laminate(p: dict, F1: np.ndarray, F2: np.ndarray, pk, rlim: float, prune: float = 1e-15):
    """
    The pair list of a laminate of F₁ and F₂ layers: distances, weights b_i b_j
    (per parent cell, ordered pairs i ≠ j) and σ² = U_i + U_j. `pk(M)` returns
    P(k | M), k = 0..M, for a pair spanning M gaps. A homogeneous crystal is
    F₁ = F₂ = F with any pk. Weights below `prune` × b² are dropped (they are
    under 1e-15 of G, below the sum's round-off).
    """
    a = p["a"]
    bA, bB = engine.B_NEUTRON[p["A"]], engine.B_NEUTRON[p["B"]]
    uA, uB = p["uA"], p["uB"]
    G = F1 - F2
    R, m_R, T, m_T = _vectors(a, rlim)
    ds, ws, ss = [], [], []
    # Ni–Ni and Fe–Fe at R, and Ni→Fe at R + τ counted twice (Fe→Ni at −(R + τ) spans the same gaps, the same distance).
    for V, mm, w0, s2 in ((R, m_R, bA * bA, 2 * uA), (R, m_R, bB * bB, 2 * uB), (T, m_T, 2 * bA * bB, uA + uB)):
        A, B = V @ F2.T, V @ G.T  # F_eff·v = F₂v + f·(F₁ − F₂)v
        for M in np.unique(np.abs(mm)):
            sel = np.abs(mm) == M
            P = np.asarray(pk(int(M)), dtype=float)
            ks = np.nonzero(P > prune)[0]
            f = ks / M if M > 0 else np.zeros(1)
            d = np.linalg.norm(A[sel][:, None, :] + f[None, :, None] * B[sel][:, None, :], axis=2)
            ds.append(d.ravel()); ws.append(np.broadcast_to(w0 * P[ks], d.shape).ravel()); ss.append(np.full(d.size, s2))
    d, w, s2 = engine._compact(np.concatenate(ds), np.concatenate(ws), np.concatenate(ss), rlim)
    norm = 2 * ((bA + bB) / 2) ** 2  # N⟨b⟩², two atoms per parent cell
    # Number density of the deformed crystal: the ensemble's mean volume per parent cell.
    rho0 = 2 / (a**3 * p.get("vol_ratio", 1.0))
    return d, w, s2, norm, rho0, rlim


def pair_table_crystal(p: dict, F: np.ndarray, rlim: float):
    """A homogeneous crystal: every cell deformed by F (F = I the parent, F = F₁ the local single variant)."""
    q = {**p, "vol_ratio": float(np.linalg.det(F))}
    return pair_table_laminate(q, F, F, lambda M: np.eye(1, M + 1)[0], rlim)


def pair_table_twin(p: dict, e: float, ell: float, rlim: float, exact: bool = True):
    """The ensemble laminate: variants U₁/U₂ (strain e), mean layer thickness ℓ (Å)."""
    F1, F2 = twin_F(e, exact)
    h = p["a"] / np.sqrt(2)
    pw = h / ell
    if not 0 < pw <= 1:
        raise ValueError(f"ℓ = {ell} Å is thinner than one plane spacing {h:.3f} Å")
    cache: dict[int, np.ndarray] = {}

    def pk(M: int) -> np.ndarray:
        if M not in cache:
            cache[M] = markov_k_distribution(M, pw)
        return cache[M]

    return pair_table_laminate({**p, "vol_ratio": ensemble_vol_ratio(F1, F2)}, F1, F2, pk, rlim)


def ensemble_vol_ratio(F1: np.ndarray, F2: np.ndarray) -> float:
    """The laminate's volume per parent cell: half the layers in each variant, det F₁ = det F₂."""
    return float(0.5 * (np.linalg.det(F1) + np.linalg.det(F2)))


def same_layer_fraction(a: float, ell: float, rlim: float, bins: np.ndarray, weights: str = "pairs"):
    """
    The discrete same-layer probability per r: (1 − p)^(|m|−1) for |m| ≥ 1 and
    1 for m = 0, averaged over the parent's pairs in each r bin with the lattice
    sum's weights (b_i b_j), next to γ_lam at the bin's mean r.
    """
    p = (a / np.sqrt(2)) / ell
    R, m_R, T, m_T = _vectors(a, rlim)
    bA, bB = engine.B_NEUTRON["Ni"], engine.B_NEUTRON["Fe"]
    r = np.concatenate([np.linalg.norm(R, axis=1)] * 2 + [np.linalg.norm(T, axis=1)])
    m = np.abs(np.concatenate([m_R, m_R, m_T]))
    w = np.concatenate([np.full(len(R), bA * bA), np.full(len(R), bB * bB), np.full(len(T), 2 * bA * bB)])
    same = np.where(m == 0, 1.0, (1 - p) ** np.maximum(m - 1, 0))
    out = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        sel = (r >= lo) & (r < hi)
        if sel.any():
            rc = float(np.average(r[sel], weights=w[sel]))
            out.append({"r": rc, "same_layer": float(np.average(same[sel], weights=w[sel])), "gamma_lam": float(gamma_lam(rc, ell))})
    return out


def gamma_lam(r, ell: float):
    x = np.asarray(r, dtype=float) / ell
    return np.where(x > 0, -np.expm1(-x) / np.where(x > 0, x, 1.0), 1.0)


def pair_table_mixture(p: dict, e: float, ell: float, rlim: float, exact: bool = True):
    """
    The domain picture applied pair by pair: a pair with no wall between its
    sites (probability (1 − p)^(|m|−1)) has the local distance (F₁v or F₂v,
    ½ each), any other pair the parent's. Compared with the true laminate it
    isolates whether pairs across walls see the average structure.
    """
    F1, F2 = twin_F(e, exact)
    a = p["a"]
    pw = (a / np.sqrt(2)) / ell
    bA, bB = engine.B_NEUTRON[p["A"]], engine.B_NEUTRON[p["B"]]
    uA, uB = p["uA"], p["uB"]
    R, m_R, T, m_T = _vectors(a, rlim)
    ds, ws, ss = [], [], []
    for V, mm, w0, s2 in ((R, m_R, bA * bA, 2 * uA), (R, m_R, bB * bB, 2 * uB), (T, m_T, 2 * bA * bB, uA + uB)):
        m = np.abs(mm)
        same = np.where(m == 0, 1.0, (1 - pw) ** np.maximum(m - 1, 0))
        for F, share in ((F1, 0.5), (F2, 0.5)):
            ds.append(np.linalg.norm(V @ F.T, axis=1)); ws.append(w0 * share * same); ss.append(np.full(len(V), s2))
        ds.append(np.linalg.norm(V, axis=1)); ws.append(w0 * (1 - same)); ss.append(np.full(len(V), s2))
    d, w, s2 = engine._compact(np.concatenate(ds), np.concatenate(ws), np.concatenate(ss), rlim)
    norm = 2 * ((bA + bB) / 2) ** 2
    rho0 = 2 / (a**3 * ensemble_vol_ratio(F1, F2))
    return d, w, s2, norm, rho0, rlim
