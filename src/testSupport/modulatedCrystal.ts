/**
 * The intensities of an invented crystal with a k-modulated moment, worked out
 * with no code of the engine: what the supercell fit's tests are held to.
 *
 *   I(q) = k·k_b · Σ_m w_m·( y·|F_N(R_m·q)|² + |F_M⊥(R_m·q)|² ),   q = h or h + k
 *
 * in the base cell throughout, by the infinite crystal's sums: F_N where q is a
 * reciprocal-lattice point; F_M where q − k or q + k is one, from
 * Σ_L cos(2πk·L + φ)·e^{2πi q·L} = ½e^{iφ} at q + k, ½e^{−iφ} at q − k, per cell.
 * An atom's image under (R, t) is at R·x + t, and its displacement factor at h
 * is the atom's own at the turned index h·R, so no tensor is turned. A moment
 * lies along unit axes, so M·q̂ needs no Cartesian frame.
 *
 * Scattering lengths Mn −3.73, O 5.803 fm (NIST); Mn²⁺ ⟨j0⟩ of ITC Vol. C, table
 * 4.4.5.4; 2.695 fm/µB.
 */
export type V3 = readonly [number, number, number];
export type M3 = readonly [V3, V3, V3];
export interface CrystalAtom {
  readonly label: string;
  readonly element: "Mn" | "O";
  readonly x: V3;
  readonly occupancy: number;
  /** U11, U22, U33, U12, U13, U23 (Å²). */
  readonly u: readonly [number, number, number, number, number, number];
}
export interface ModulatedCrystal {
  /** a, b, c (Å), α, β, γ (degrees). */
  readonly cell: readonly [number, number, number, number, number, number];
  readonly operations: readonly { readonly xyz: string; readonly R: M3; readonly t: V3 }[];
  readonly atoms: readonly CrystalAtom[];
  readonly k: V3;
  /** On every image of the first atom: amplitude (µB), direction along the cell's axes, phase (radians). */
  readonly moment: { readonly amplitude: number; readonly direction: V3; readonly phase: number };
  readonly wavelength: number;
}
export interface Terms {
  readonly scale: number;
  /** SHELXL's x. */
  readonly extinction?: number;
  readonly twin?: { readonly R: M3; readonly fraction: number };
}

const rad = Math.PI / 180;
const whole = (q: V3): boolean => q.every((x) => Math.abs(x - Math.round(x)) < 1e-6);
const add = (a: V3, b: V3, s: number): V3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
/** q·R, a row times a matrix. */
const rowTimes = (q: V3, R: M3): V3 => [0, 1, 2].map((j) => q[0] * R[0][j]! + q[1] * R[1][j]! + q[2] * R[2][j]!) as unknown as V3;
const times = (R: M3, q: V3): V3 => R.map((r) => r[0] * q[0] + r[1] * q[1] + r[2] * q[2]) as unknown as V3;
const wrap = (x: number): number => ((x % 1) + 1) % 1;

/** 1/d² and the reciprocal axes' lengths, from the cell's own formulas. */
function geometry([a, b, c, al, be, ga]: ModulatedCrystal["cell"]): { inv: (q: V3) => number; star: V3; cosines: V3 } {
  const [ca, cb, cg] = [Math.cos(al * rad), Math.cos(be * rad), Math.cos(ga * rad)];
  const [sa, sb, sg] = [Math.sin(al * rad), Math.sin(be * rad), Math.sin(ga * rad)];
  const v = Math.sqrt(1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg);
  const star: V3 = [sa / (a * v), sb / (b * v), sg / (c * v)];
  const [cas, cbs, cgs] = [(cb * cg - ca) / (sb * sg), (ca * cg - cb) / (sa * sg), (ca * cb - cg) / (sa * sb)];
  return {
    star, cosines: [ca, cb, cg],
    inv: ([h, k, l]) => (h * star[0]) ** 2 + (k * star[1]) ** 2 + (l * star[2]) ** 2 + 2 * (k * l * star[1] * star[2] * cas + h * l * star[0] * star[2] * cbs + h * k * star[0] * star[1] * cgs),
  };
}

/** |F_N|² and |F_M⊥|² (fm²) at a point q of reciprocal space, and s = sinθ/λ. */
export function crystalParts(c: ModulatedCrystal, q: V3): { nuclear: number; magnetic: number; s: number } {
  const g = geometry(c.cell);
  const inv = g.inv(q);
  const s = Math.sqrt(inv) / 2;
  const damp = (a: CrystalAtom, at: V3): number => {
    const [x, y, z] = [at[0] * g.star[0], at[1] * g.star[1], at[2] * g.star[2]];
    return Math.exp(-2 * Math.PI ** 2 * (a.u[0] * x * x + a.u[1] * y * y + a.u[2] * z * z + 2 * (a.u[3] * x * y + a.u[4] * x * z + a.u[5] * y * z)));
  };
  /** Σ over an atom's images of occ·T·e^{2πi q·r}, each image in the first cell. */
  const images = (a: CrystalAtom): [number, number] => c.operations.reduce<[number, number]>(([re, im], { R, t }) => {
    const r = times(R, a.x).map((x, i) => wrap(x + t[i]!));
    const phase = 2 * Math.PI * (q[0] * r[0]! + q[1] * r[1]! + q[2] * r[2]!);
    const w = a.occupancy * damp(a, rowTimes(q, R));
    return [re + w * Math.cos(phase), im + w * Math.sin(phase)];
  }, [0, 0]);

  let nuclear = 0;
  if (whole(q)) {
    const f = c.atoms.reduce<[number, number]>(([re, im], a) => { const z = images(a); const b = a.element === "Mn" ? -3.73 : 5.803; return [re + b * z[0], im + b * z[1]]; }, [0, 0]);
    nuclear = f[0] ** 2 + f[1] ** 2;
  }
  // The modulation's coefficient at q: both terms where 2k is a lattice vector.
  const { amplitude, direction: d, phase } = c.moment;
  let [re, im] = [0, 0];
  if (whole(add(q, c.k, 1))) { re += Math.cos(phase) / 2; im += Math.sin(phase) / 2; }
  if (whole(add(q, c.k, -1))) { re += Math.cos(phase) / 2; im -= Math.sin(phase) / 2; }
  let magnetic = 0;
  if (re !== 0 || im !== 0) {
    const [ca, cb, cg] = g.cosines;
    const length = Math.sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2 + 2 * (d[1] * d[2] * ca + d[0] * d[2] * cb + d[0] * d[1] * cg));
    // Along the unit axes, m̂·q = Σ d_i·q_i/a_i.
    const along = (d[0] * q[0]) / c.cell[0] + (d[1] * q[1]) / c.cell[1] + (d[2] * q[2]) / c.cell[2];
    const perp2 = 1 - (along / length) ** 2 / inv;
    const j0 = 0.422 * Math.exp(-17.684 * s * s) + 0.5948 * Math.exp(-6.005 * s * s) + 0.0043 * Math.exp(0.609 * s * s) - 0.0219;
    const z = images(c.atoms[0]!);
    magnetic = (2.695 * j0 * amplitude) ** 2 * perp2 * (z[0] ** 2 + z[1] ** 2) * (re * re + im * im);
  }
  return { nuclear, magnetic, s };
}

/** I(q)/k_b. */
export function crystalIntensity(c: ModulatedCrystal, q: V3, { scale, extinction = 0, twin }: Terms): number {
  const domain = (at: V3): number => {
    const { nuclear, magnetic, s } = crystalParts(c, at);
    return nuclear / Math.sqrt(1 + (0.001 * extinction * nuclear * c.wavelength ** 3) / Math.sin(2 * Math.asin(s * c.wavelength))) + magnetic;
  };
  return scale * (twin ? (1 - twin.fraction) * domain(q) + twin.fraction * domain(times(twin.R, q)) : domain(q));
}

/** Reciprocal-lattice points within 1/d ≤ `max` of the origin after `shift` (k for satellites), one of each ±pair left in. */
export function points(c: ModulatedCrystal, max: number, shift: V3 = [0, 0, 0]): V3[] {
  const { inv } = geometry(c.cell);
  const out: V3[] = [];
  const n = 8;
  for (let h = -n; h <= n; h++) for (let k = -n; k <= n; k++) for (let l = -n; l <= n; l++) {
    const r2 = inv(add([h, k, l], shift, 1));
    if (r2 > 1e-9 && r2 <= max * max) out.push([h, k, l]);
  }
  return out;
}
