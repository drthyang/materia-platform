/**
 * A twin domain's index in a magnetic supercell, D·R·D⁻¹·h, is worked out in
 * floating point: 14.999999999999998 for 15. The structure-factor plan keeps
 * integers and cut it to 14, so the domain gave another reflection's intensity.
 * And a point near a lattice node is not on it: with 11 and 12 cells along two
 * axes that a law mixes, 1/132 away.
 *
 * What is whole is worked out here in integers, and the intensities in
 * testSupport/modulatedCrystal.ts, with no code of the engine.
 */
import { describe, expect, it } from "vitest";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { supercellTwinLaw, magneticSupercellFit } from "@/core/workflow/magneticSupercellFit";
import { magneticComparison } from "@/core/workflow/magnetic";
import { domainIndices, scatters } from "@/core/workflow/singleCrystalRefinement";
import { crystalIntensity, points, type M3, type ModulatedCrystal, type V3 } from "@/testSupport/modulatedCrystal";

const SWAP: M3 = [[0, 1, 0], [1, 0, 0], [0, 0, -1]];
/** A 2 across a hexagonal axis: its first row mixes h and k. */
const MIX: M3 = [[-1, -1, 0], [0, 1, 0], [0, 0, -1]];
/** A law of a face-centred lattice in its primitive cell: the second row takes the other two axes. */
const SUM: M3 = [[-1, 0, 0], [1, 1, 1], [0, 0, -1]];
const PAIRS = Array.from({ length: 144 }, (_, i) => [1 + (i % 12), 1 + Math.floor(i / 12)] as const);
const range = (n: number): number[] => Array.from({ length: 2 * n + 1 }, (_, i) => i - n);

describe("the index of a twin domain in the supercell", () => {
  it.each([["(k, h, −l)", SWAP], ["(−h − k, k, −l)", MIX], ["(−h, h + k + l, −l)", SUM]] as const)("%s: whole, and the very integer, where it is one, for every pair of multiplicities up to 12", (_name, R) => {
    let nearest = 1;
    for (const [n1, n2] of PAIRS) for (const n of [[n1, n2, 1], [n1, 1, n2]] as const) {
      const law = supercellTwinLaw({ matrix: R }, { multiplicity: n, kInteger: [0, 0, 0] });
      const hkl = range(13).flatMap((h) => range(13).flatMap((k) => [-13, -5, 0, 1, 12].map((l) => ({ h: 3 * h + 1, k: 3 * k, l }))));
      const at = domainIndices(law, hkl);
      const has = scatters(at, hkl);
      const N = n[0] * n[1] * n[2];
      hkl.forEach(({ h, k, l }, i) => {
        // h′ᵢ = nᵢ·Σⱼ Rᵢⱼ·hⱼ/nⱼ, over the common denominator n₁·n₂·n₃.
        const top = [0, 1, 2].map((r) => n[r]! * (R[r]![0] * h * (N / n[0]) + R[r]![1] * k * (N / n[1]) + R[r]![2] * l * (N / n[2])));
        for (const t of top) if (t % N !== 0) nearest = Math.min(nearest, Math.abs(t / N - Math.round(t / N)));
        const whole = top.every((t) => t % N === 0);
        const got = [at[i]!.h, at[i]!.k, at[i]!.l];
        if (has[i] !== whole) throw new Error(`${n.join("×")} (${h} ${k} ${l}): ${got.join(" ")} is ${whole ? "" : "not "}on the lattice`);
        if (whole && !got.every((x, j) => x === top[j]! / N)) throw new Error(`${n.join("×")} (${h} ${k} ${l}): ${got.join(" ")}`);
      });
    }
    // The nearest a point comes to a node it is not on.
    if (R === SUM) expect(nearest).toBeCloseTo(1 / 132, 9);
    else expect(nearest).toBeGreaterThan(1 / 12 - 1e-9);
  });
});

const crystal = (cell: ModulatedCrystal["cell"], k: V3): ModulatedCrystal => ({
  cell, wavelength: 1, k, moment: { amplitude: 0, direction: [0, 0, 1], phase: 0 },
  operations: [{ xyz: "x,y,z", R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }],
  atoms: [{ label: "Mn1", element: "Mn", x: [0, 0, 0], occupancy: 1, u: [0, 0, 0, 0, 0, 0] }, { label: "O1", element: "O", x: [0.17, 0.29, 0.41], occupancy: 1, u: [0.01, 0.01, 0.01, 0, 0, 0] }],
});
/** The panel's intensities of a twinned crystal at a scale of 1, for these nuclear reflections and satellites. */
function calculated(c: ModulatedCrystal, R: M3, nuclear: readonly V3[], satellites: readonly V3[] = []): number[] {
  const file = (id: string, hkl: readonly V3[]) => ({ id, name: id, radiation: { kind: "neutron" as const, wavelength: 1 }, reflections: hkl.map(([h, k, l]) => ({ h, k, l, iObs: 1, sigma: 1 })) });
  const [a, b, cc, alpha, beta, gamma] = c.cell;
  const fit = magneticSupercellFit({
    structure: {
      id: "s", name: "s", cell: { a, b, c: cc, alpha, beta, gamma }, spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
      sites: c.atoms.map((x) => ({ label: x.label, element: x.element, ...(x.element === "Mn" ? { oxidationState: 2 } : {}), position: [...x.x] as [number, number, number], occupancy: 1, adp: { kind: "anisotropic" as const, uAniso: x.u } })),
    },
    nuclear: { ...file("n", nuclear), twinLaws: [{ matrix: R }] }, magnetic: file("m", satellites), k: [...c.k] as [number, number, number],
    ions: [{ site: "Mn1", direction: [0, 0, 1], phase: c.moment.phase }], moment: c.moment.amplitude,
    parameters: [{ id: "twin_1", label: "", kind: "twinFraction", value: 0.35, initialValue: 0.35, fixed: true }], bindings: [{ parameterId: "twin_1", kind: "twinFraction", targetId: "n", targetKey: "1" }],
  });
  const N = fit.expansion.supercell.multiplicity.reduce((x, y) => x * y, 1);
  return magneticComparison(fit.expansion.structure, fit.magnetic, fit.dataset, fit.parameters.map((p) => (p.id === "scale" ? { ...p, value: 1 / N ** 2 } : p)), fit.bindings).map((r) => r.iTotal);
}

describe("the intensity of a twinned crystal in the supercell", () => {
  it("the reviewer's case: k = (1/3, 1/11, 0), one Mn, (0 5 0): 13.9129, where it was 9.0434", () => {
    const c = crystal([5, 5, 5, 90, 90, 90], [1 / 3, 1 / 11, 0]);
    expect(calculated({ ...c, atoms: [c.atoms[0]!] }, SWAP, [[0, 5, 0]])[0]).toBeCloseTo(3.73 ** 2, 6);
  });

  it.each([["(k, h, −l), tetragonal", SWAP, [5, 5, 6, 90, 90, 90]], ["(−h − k, k, −l), hexagonal", MIX, [5, 5, 6, 90, 90, 120]]] as const)("%s: every pair of multiplicities up to 12, nuclear and satellites, against the base cell by hand", (_name, R, cell) => {
    for (const [n1, n2] of PAIRS) {
      const c: ModulatedCrystal = { ...crystal(cell, [n1 === 1 ? 0 : 1 / n1, n2 === 1 ? 0 : 1 / n2, 0]), moment: { amplitude: 2, direction: [0, 0, 1], phase: 0.3 } };
      const nuclear = points(c, 1.1).filter((_, i) => i % 9 === 0);
      const satellites = points(c, 0.6, c.k).filter((_, i) => i % 7 === 0);
      const want = [...nuclear, ...satellites.map((h): V3 => [h[0] + c.k[0], h[1] + c.k[1], h[2] + c.k[2]])].map((q) => crystalIntensity(c, q, { scale: 1, twin: { R, fraction: 0.35 } }));
      // k = 0 along both axes puts the moments on the nuclear reflections, and the panel does not take it.
      if (n1 === 1 && n2 === 1) continue;
      calculated(c, R, nuclear, satellites).forEach((got, i) => { if (Math.abs(got - want[i]!) > 1e-7 * Math.max(...want)) throw new Error(`${n1}×${n2}, row ${i}: ${got} against ${want[i]}`); });
    }
  }, 60_000);
});
