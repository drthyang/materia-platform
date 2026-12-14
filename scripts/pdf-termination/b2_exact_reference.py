"""
The exact Qmax band limit of a known G(r): the oracle of
src/core/workflow/pdfBandLimitExact.test.ts (THY-130).

numpy/scipy only, and no MATERIA code: an own pair-sum engine for a cubic
two-site (CsCl-type) crystal gives the unterminated G(r), and the band limit of
an odd G(r) known on 0 < r < ∞,

    G_t(r) = ∫₀^∞ G(r′) [K(r − r′) − K(r + r′)] dr′,   K(x) = sin(Qmax·x)/(π·x),

is summed directly on the lattice r_k = k·h over ALL of g, carried out to where
the Qdamp envelope has killed it. The rectangle rule is exact to round-off
here: G is a sum of Gaussians of σ ≳ 0.07 Å, so its spectrum is gone long
before the lattice's π/h = 314 Å⁻¹. Two other routes check the sum each time
the fixture is written: an FFT of the odd extension, and a cut in Q space
(F(Q) by a sine transform of all of g, zero above Qmax, transformed back).

The case is the ξ benchmark's B2 toy at its true values: cubic Ni/Fe,
a = 2.9 Å, U = 0.005 Å², neutron (b = 10.3, 9.45 fm), Qdamp 0.03, Qbroad
0.01 Å⁻¹, Qmax 25 Å⁻¹, step 0.01 Å. Strong reflections sit at 24.89 and
25.08 Å⁻¹, on either side of Qmax: the Bragg weight near Qmax that makes the
K(r + r′) term count at every r.

    python scripts/pdf-termination/b2_exact_reference.py
        → src/core/pdf/fixtures/b2BandLimitExact.json

A curve `g` is the array of G(r_k), k = 1 … N: g[k − 1] (G(0) = 0).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from scipy.signal import fftconvolve

TWO_PI = 2 * np.pi


def kernel(h: float, qmax: float, length: int) -> np.ndarray:
    """h·K(d·h), d = 0 … length − 1."""
    d = np.arange(length, dtype=float)
    k = np.empty(length)
    k[0] = h * qmax / np.pi
    x = d[1:] * h
    k[1:] = np.sin(qmax * x) / (np.pi * x) * h
    return k


def exact_rows(g: np.ndarray, h: float, qmax: float, k_rows: np.ndarray, chunk: int = 256) -> np.ndarray:
    """The exact band limit at lattice rows `k_rows` (direct sum over all of g, both terms)."""
    n = len(g)
    kj = np.arange(1, n + 1)
    kern = kernel(h, qmax, 2 * n + int(k_rows.max()) + 2)
    out = np.empty(len(k_rows))
    for c0 in range(0, len(k_rows), chunk):
        ki = np.asarray(k_rows[c0 : c0 + chunk])[:, None]
        out[c0 : c0 + chunk] = kern[np.abs(ki - kj[None, :])] @ g - kern[ki + kj[None, :]] @ g
    return out


def exact_all_fft(g: np.ndarray, h: float, qmax: float) -> np.ndarray:
    """The exact band limit at every row k = 1 … N by one FFT convolution of the odd extension (≈1e-12; for sweeps)."""
    n = len(g)
    odd = np.concatenate([-g[::-1], [0.0], g])  # k = −N … N
    kern = kernel(h, qmax, 2 * n + 1)
    sym = np.concatenate([kern[:0:-1], kern])  # d = −2N … 2N
    full = fftconvolve(odd, sym, mode="full")
    # full[m] = Σ odd[i]·sym[m − i]; odd index i ↔ k = i − N, sym index s ↔ d = s − 2N; row k ↔ m = k + 3N.
    return full[3 * n + 1 : 3 * n + 1 + n]


def exact_rows_qspace(g: np.ndarray, h: float, qmax: float, k_rows: np.ndarray, oversample: int = 16) -> np.ndarray:
    """F(Q) = ∫G sin(Qr) dr over all of g; G_t(r) = (2/π)∫₀^Qmax F sin(Qr) dQ, Gauss–Legendre panels in Q."""
    n = len(g)
    r = np.arange(1, n + 1) * h
    panel = np.pi / (r[-1]) / 1.0  # one panel per half-period of the fastest F(Q) wiggle
    edges = np.linspace(0, qmax, int(np.ceil(qmax / panel)) + 1)
    x, w = np.polynomial.legendre.leggauss(oversample)
    out = np.zeros(len(k_rows))
    rr = np.asarray(k_rows) * h
    for a, b in zip(edges[:-1], edges[1:]):
        q = 0.5 * (b - a) * x + 0.5 * (a + b)
        wq = 0.5 * (b - a) * w
        F = np.sin(np.outer(q, r)) @ g * h
        out += (2 / np.pi) * (np.sin(np.outer(rr, q)) @ (wq * F))
    return out

# ---------------------------------------------------------------------------
# An own G(r) engine for a cubic two-site (CsCl-type) crystal, for the sweeps:
# pair shells counted by sums of three squares, so r can run to ~1000 Å.
# G(r) = E(r)·[(1/(N⟨b⟩²)) Σ_{i≠j} b_i b_j 𝒩(r; r_ij, σ_ij)/r_ij − 4πρ₀r],
# σ_ij² = (U_i + U_j)(1 + Qbroad² r_ij²), E = exp(−(Qdamp·r)²/2)  (PDFfit2 form).
# ---------------------------------------------------------------------------

def _three_squares(nmax: int, odd: bool) -> np.ndarray:
    """c[n] = number of integer triples (odd: triples of odd integers) with x² + y² + z² = n, n ≤ nmax."""
    one = np.zeros(nmax + 1)
    if odd:
        v = np.arange(1, int(np.sqrt(nmax)) + 1, 2)
        one[v * v] = 2
    else:
        v = np.arange(1, int(np.sqrt(nmax)) + 1)
        one[0] = 1
        one[v * v] = 2
    two = np.rint(fftconvolve(one, one)[: nmax + 1])
    return np.rint(fftconvolve(two, one)[: nmax + 1])


def cubic_b2_g(
    n_points: int,
    h: float,
    a: float,
    bA: float,
    bB: float,
    uA: float,
    uB: float,
    qdamp: float,
    qbroad: float,
    nsig: float = 9.0,
) -> np.ndarray:
    """Unterminated G(r_k), k = 1 … n_points, of the cubic B2 crystal (A at 0, B at ½½½)."""
    rmax = n_points * h
    reach = rmax + 12.0
    nmax = int((reach / a) ** 2) + 1
    same = _three_squares(nmax, odd=False)
    n = np.nonzero(same)[0]
    n = n[n > 0]
    d_same, m_same = a * np.sqrt(n), same[n]
    cross = _three_squares(4 * nmax, odd=True)
    m = np.nonzero(cross)[0]
    d_cross, m_cross = 0.5 * a * np.sqrt(m), cross[m]
    keep = d_cross <= reach
    d_cross, m_cross = d_cross[keep], m_cross[keep]
    d = np.concatenate([d_same, d_same, d_cross])
    w = np.concatenate([bA * bA * m_same, bB * bB * m_same, 2 * bA * bB * m_cross])
    s2 = np.concatenate([np.full(len(d_same), 2 * uA), np.full(len(d_same), 2 * uB), np.full(len(d_cross), uA + uB)])
    sig = np.sqrt(s2 * (1 + (qbroad * d) ** 2))
    amp = w / d / (np.sqrt(TWO_PI) * sig)
    rdf = np.zeros(n_points + 1)  # index k = 0 … n_points
    half = np.ceil(nsig * sig / h).astype(int)
    order = np.argsort(half)
    d, sig, amp, half = d[order], sig[order], amp[order], half[order]
    start = 0
    while start < len(d):
        k = half[start]
        stop = np.searchsorted(half, k, side="right")
        offs = np.arange(-k, k + 1)
        for c0 in range(start, stop, 4000):
            c1 = min(stop, c0 + 4000)
            centre = np.rint(d[c0:c1] / h).astype(int)
            idx = centre[:, None] + offs[None, :]
            ok = (idx >= 0) & (idx <= n_points)
            x = idx * h - d[c0:c1, None]
            val = amp[c0:c1, None] * np.exp(-0.5 * (x / sig[c0:c1, None]) ** 2)
            np.add.at(rdf, idx[ok], val[ok])
        start = stop
    r = np.arange(n_points + 1) * h
    norm = 2 * ((bA + bB) / 2) ** 2
    g = (rdf / norm - 4 * np.pi * (2 / a**3) * r) * np.exp(-0.5 * (qdamp * r) ** 2)
    return g[1:]

def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x))))


# The case, and the rows kept: every 5th lattice row of the fit window 1.5–60 Å.
H, QMAX = 0.01, 25.0
A, B_NI, B_FE, U = 2.9, 10.3, 9.45, 0.005
QDAMP, QBROAD = 0.03, 0.01
CARRY = 250.0  # Å: the envelope is exp(−(0.03·250)²/2) = 6e-13 there
K_LO, K_HI, K_EVERY = 150, 6000, 5

if __name__ == "__main__":
    g = cubic_b2_g(int(round(CARRY / H)), H, A, B_NI, B_FE, U, U, QDAMP, QBROAD)
    rows = np.arange(K_LO, K_HI + 1, K_EVERY)
    exact = exact_rows(g, H, QMAX, rows)
    by_fft = exact_all_fft(g, H, QMAX)[rows - 1]
    by_q = exact_rows_qspace(g, H, QMAX, rows[::10])
    shorter = exact_rows(g[: int(round(180.0 / H))], H, QMAX, rows[::10])
    checks = {
        "directSumVsFftOfOddExtension": float(np.abs(exact - by_fft).max()),
        "directSumVsQSpaceCut": float(np.abs(exact[::10] - by_q).max()),
        "carried250VsCarried180": float(np.abs(exact[::10] - shorter).max()),
    }
    for name, value in checks.items():
        print(f"{name}: max |Δ| {value:.2e} Å⁻²")
    if checks["directSumVsFftOfOddExtension"] > 1e-11 or checks["directSumVsQSpaceCut"] > 1e-10 or checks["carried250VsCarried180"] > 1e-8:
        raise SystemExit("the three routes to the exact band limit disagree")
    out = {
        "what": "Exact Qmax band limit of the B2 toy's G(r); written by scripts/pdf-termination/b2_exact_reference.py",
        "case": {"a": A, "bNi": B_NI, "bFe": B_FE, "uIso": U, "qdamp": QDAMP, "qbroad": QBROAD, "qmax": QMAX, "step": H, "carriedTo": CARRY},
        "rows": {"kFirst": K_LO, "kLast": K_HI, "kEvery": K_EVERY},
        "rmsUnterminated": rms(g[rows - 1]),
        "rmsExact": rms(exact),
        "checks": checks,
        "exact": [float(f"{v:.10f}") for v in exact],
    }
    target = Path(__file__).resolve().parents[2] / "src/core/pdf/fixtures/b2BandLimitExact.json"
    target.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"wrote {target} ({len(rows)} rows, rms exact {out['rmsExact']:.4f} Å⁻²)")
