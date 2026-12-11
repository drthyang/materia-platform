"""
An independent G(r) engine for the ξ benchmark: numpy only, no MATERIA code.

The crystal is a B2 (CsCl-type) toy: Ni on the cube corner, Fe at the body
centre, cubic a. The local distortion moves every Fe by δ along one of the six
cube directions ±x, ±y, ±z (its variant). Inside one domain every Fe takes the
same variant; different domains take independent ones. The domains come from a
Poisson plane tessellation, so two sites r apart lie in one domain with
probability γ(r) = exp(−r/ξ): the number of planes that cut the segment
between them is Poisson with mean r/ξ.

What a powder averages over is the ensemble: every Fe–Fe pair at lattice
vector R is in one domain with probability γ(|R|) (same variant: the local
structure), and otherwise has two independent variants (the average
structure's pair). So the ensemble G(r) is a lattice sum with those weights,
exact for the domain process, with no finite-box noise. `pair_table` builds
it; `pair_table_counts` takes the same lattice sum from an explicit
configuration's per-R variant counts (verify_srreal.py checks the engine
against diffpy.srreal on such a configuration).

G(r) follows the PDFfit2 / diffpy.srreal conventions:
    G(r) = E(r)·[ (1/(N⟨b⟩²)) Σ_{i≠j} b_i b_j N(r; r_ij, σ_ij) / r_ij − 4π r ρ₀ ]
    σ_ij² = (U_i + U_j)·(1 − δ1/r_ij − δ2/r_ij² + Qbroad²·r_ij²)
    E(r) = exp(−(Qdamp·r)²/2)
then band-limited at Qmax by a sine transform to F(Q) and back. Neutron
scattering lengths (fm), Sears (1992): Ni 10.3, Fe 9.45.
"""

from __future__ import annotations

import numpy as np

B_NEUTRON = {"Ni": 10.3, "Fe": 9.45}

VARIANTS = np.array(
    [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], dtype=float
)


def lattice_vectors(a: float, rlim: float) -> np.ndarray:
    """Integer lattice vectors (in units of a) with |R|·a ≤ rlim + a (a margin for the basis)."""
    m = int(np.ceil(rlim / a)) + 1
    g = np.arange(-m, m + 1)
    ijk = np.stack(np.meshgrid(g, g, g, indexing="ij"), axis=-1).reshape(-1, 3)
    keep = np.linalg.norm(ijk, axis=1) * a <= rlim + 2 * a
    return ijk[keep]


def _compact(d: np.ndarray, w: np.ndarray, s2: np.ndarray, rlim: float):
    """Merge pairs at the same distance and width (to 1e-9 Å), keep those that reach the grid."""
    keep = (d > 1e-9) & (d <= rlim) & (w != 0)
    d, w, s2 = d[keep], w[keep], s2[keep]
    key = np.round(np.stack([d, s2], axis=1), 9)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    wsum = np.bincount(inv.ravel(), weights=w, minlength=len(uniq))
    return uniq[:, 0], wsum, uniq[:, 1]


def pair_table(p: dict, gamma, rlim: float):
    """
    The ensemble's pair list for the B2 toy: distances, weights b_i b_j (per
    unit cell, ordered pairs i ≠ j) and the thermal σ² = U_i + U_j (before the
    r-dependent broadening). `gamma(r)`: the chance that two Fe sites r apart
    lie in one domain (1: the local crystal, 0: independent variants).
    """
    a, delta = p["a"], p["delta"]
    bA, bB = B_NEUTRON[p["A"]], B_NEUTRON[p["B"]]
    uA, uB = p["uA"], p["uB"]
    R = lattice_vectors(a, rlim) * a
    tau = np.array([0.5, 0.5, 0.5]) * a
    nonzero = np.any(R != 0, axis=1)
    Rn = R[nonzero]
    rn = np.linalg.norm(Rn, axis=1)
    g = np.clip(np.asarray(gamma(rn), dtype=float), 0.0, 1.0)
    ds, ws, ss = [], [], []
    # Ni → Ni: undisplaced.
    ds.append(rn); ws.append(np.full(len(rn), bA * bA)); ss.append(np.full(len(rn), 2 * uA))
    # Ni → Fe and Fe → Ni: the Fe's variant uniform over the six (the same multiset both ways).
    for v in VARIANTS:
        d = np.linalg.norm(R + tau + delta * v, axis=1)
        ds.append(d); ws.append(np.full(len(d), 2 * bA * bB / 6)); ss.append(np.full(len(d), uA + uB))
    # Fe → Fe: one domain (same variant, the lattice vector itself) with weight γ ...
    ds.append(rn); ws.append(bB * bB * g); ss.append(np.full(len(rn), 2 * uB))
    # ... else independent variants, each of the 36 with weight (1 − γ)/36.
    for vi in VARIANTS:
        for vj in VARIANTS:
            d = np.linalg.norm(Rn + delta * (vj - vi), axis=1)
            ds.append(d); ws.append(bB * bB * (1 - g) / 36); ss.append(np.full(len(d), 2 * uB))
    d, w, s2 = _compact(np.concatenate(ds), np.concatenate(ws), np.concatenate(ss), rlim)
    norm = 2 * ((bA + bB) / 2) ** 2  # N⟨b⟩², two atoms per cell
    rho0 = 2 / a**3
    return d, w, s2, norm, rho0, rlim


def pair_table_counts(p: dict, ijk: np.ndarray, bb: np.ndarray, ab: np.ndarray, rlim: float):
    """
    The same lattice sum from an explicit configuration: `ijk` the lattice
    vectors (units of a), `bb[k, i, j]` the share of cells whose Fe has variant
    i while the Fe at +ijk[k] has variant j, `ab[j]` the share of Fe with
    variant j. On a periodic box this is that box's pair list, exactly.
    """
    a, delta = p["a"], p["delta"]
    bA, bB = B_NEUTRON[p["A"]], B_NEUTRON[p["B"]]
    uA, uB = p["uA"], p["uB"]
    R = ijk * a
    tau = np.array([0.5, 0.5, 0.5]) * a
    nonzero = np.any(ijk != 0, axis=1)
    ds, ws, ss = [], [], []
    rn = np.linalg.norm(R[nonzero], axis=1)
    ds.append(rn); ws.append(np.full(len(rn), bA * bA)); ss.append(np.full(len(rn), 2 * uA))
    for j, v in enumerate(VARIANTS):
        d = np.linalg.norm(R + tau + delta * v, axis=1)
        ds.append(d); ws.append(np.full(len(d), 2 * bA * bB * ab[j])); ss.append(np.full(len(d), uA + uB))
    for i, vi in enumerate(VARIANTS):
        for j, vj in enumerate(VARIANTS):
            d = np.linalg.norm(R[nonzero] + delta * (vj - vi), axis=1)
            ds.append(d); ws.append(bB * bB * bb[nonzero, i, j]); ss.append(np.full(len(d), 2 * uB))
    d, w, s2 = _compact(np.concatenate(ds), np.concatenate(ws), np.concatenate(ss), rlim)
    norm = 2 * ((bA + bB) / 2) ** 2
    rho0 = 2 / a**3
    return d, w, s2, norm, rho0, rlim


def broadened_sigma(d: np.ndarray, s2: np.ndarray, inst: dict) -> np.ndarray:
    f = 1 - inst.get("delta1", 0.0) / d - inst.get("delta2", 0.0) / d**2 + (inst.get("qbroad", 0.0) * d) ** 2
    return np.sqrt(s2 * np.maximum(f, 0.0))


def unterminated_g(r: np.ndarray, table, inst: dict) -> np.ndarray:
    """G(r) before the Qmax band limit: the Gaussian pair sum (each peak over its r_ij), less 4πrρ₀, times the Qdamp envelope."""
    d, w, s2, norm, rho0, rlim = table
    if r[-1] > rlim - 1.0:
        raise ValueError(f"the pair table reaches {rlim} Å, the grid {r[-1]:.1f} Å: build it further")
    sig = broadened_sigma(d, s2, inst)
    dr = r[1] - r[0]
    rdf = np.zeros_like(r)
    reach = np.ceil(6 * sig / dr).astype(int)
    order = np.argsort(reach)
    d, w, sig, reach = d[order], w[order], sig[order], reach[order]
    start = 0
    while start < len(d):
        k = reach[start]
        stop = np.searchsorted(reach, k, side="right")
        for c0 in range(start, stop, 20000):
            c1 = min(stop, c0 + 20000)
            centre = np.rint((d[c0:c1] - r[0]) / dr).astype(int)
            offs = np.arange(-k, k + 1)
            idx = centre[:, None] + offs[None, :]
            ok = (idx >= 0) & (idx < len(r))
            x = r[np.clip(idx, 0, len(r) - 1)] - d[c0:c1, None]
            # Each peak is divided by its own r_ij, as diffpy.srreal does (checked: 1e-6 against srreal).
            val = (w[c0:c1] / d[c0:c1])[:, None] * np.exp(-0.5 * (x / sig[c0:c1, None]) ** 2) / (np.sqrt(2 * np.pi) * sig[c0:c1, None])
            np.add.at(rdf, idx[ok], val[ok])
        start = stop
    g = rdf / norm - 4 * np.pi * rho0 * r
    env = np.exp(-0.5 * (inst.get("qdamp", 0.0) * r) ** 2)
    return g * env


def sine_basis(r: np.ndarray, qmax: float, dq: float):
    """The Q grid (midpoints up to Qmax) and the matrix sin(Q·r)."""
    q = np.arange(0.5 * dq, qmax, dq)
    return q, np.sin(np.outer(q, r))


def band_limit(r: np.ndarray, g: np.ndarray, qmax: float) -> np.ndarray:
    """F(Q) = ∫G sin(Qr) dr on the whole grid, then G(r) = (2/π) ∫₀^Qmax F sin(Qr) dQ."""
    dr = r[1] - r[0]
    dq = np.pi / (r[-1] + dr) / 2
    q, S = sine_basis(r, qmax, dq)
    F = S @ g * dr
    return (2 / np.pi) * (S.T @ F) * dq


def gofr(r_out: np.ndarray, table, inst: dict, qmax: float, pad: float = 12.0) -> np.ndarray:
    """
    The terminated G(r) on `r_out` (uniform), computed on a grid from 0 to
    r_out[-1] + pad (the pair table must reach past it). The band limit of a
    finite grid differs from the infinite one by about 1e-4 of the rms G
    (checked against pads of 10–45 Å), well below the noise the benchmark adds.
    """
    dr = r_out[1] - r_out[0]
    n0 = int(round(r_out[0] / dr))
    r = np.arange(0, r_out[-1] + pad + dr / 2, dr)
    g = unterminated_g(r, table, inst)
    gt = band_limit(r, g, qmax) if qmax > 0 else g
    return gt[n0 : n0 + len(r_out)]


def noise_basis(r: np.ndarray, qmax: float, dq: float = 0.01):
    """Band-limited noise: G_n(r) = (2/π) Σ_k ε_k sin(Q_k r) ΔQ, ε_k ~ N(0, 1) per unit σ_F. Returns the matrix and σ_G(r) per unit σ_F."""
    q, S = sine_basis(r, qmax, dq)
    M = (2 / np.pi) * dq * S.T  # r × Q
    return M, np.sqrt((M**2).sum(axis=1))
