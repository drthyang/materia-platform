import { describe, expect, it } from "vitest";
import { parseCif } from "@/parsers/cif";
import { parsePdfData } from "@/parsers/pdfData";
import { activationOf, listSubgroups, parseBound, queryGroups } from "@/app/pdfSubgroups";
import { liveStateOf, pdfFit, pdfPage, withFit, withFixed } from "@/app/pdfPage";
import { ComputeClient } from "@/workers/computeClient";

/**
 * THY-70: Refine on an activated Pnma child returned mode amplitudes of
 * 72 036 Å (seen by PR #159's browser check on 2026-11-03, reproduced here
 * with the same inputs on that commit and on main, to every printed digit).
 *
 * The inputs are #159's, rebuilt here: cubic SrTiO₃ as a CIF and a G(r) that
 * is not SrTiO₃'s, six Gaussians up to 5.52 Å on a baseline, 1–20 Å, with no
 * radiation named (read as X-ray). The page's default window is 1.5–20 Å.
 * Subgroups, 2×2×2, the first Pnma row, Activate (the order parameter M3 + R8
 * kicked, five secondary modes at 0), Free all, Refine.
 *
 * Why it ran away: the secondary modes sit at exactly 0, where the engine sets
 * no shift cap on a cycle's first trial (#177), and their columns are tiny
 * (first order in the kick), so the unit-diagonal solve proposes thousands of
 * Å. The trial was ACCEPTED because the forward model lost the moved atoms'
 * pairs (the pair search assumes every atom within about a cell of the others;
 * see pairEnumerator.test.ts), and losing pairs lowered χ² on this peak-poor
 * G(r). From there every mode column is dead (the far atoms pair with nothing),
 * so the fit stays at the nonsense point and calls it converged. With the
 * pairs counted whatever image an atom is listed at, the same trial goes uphill
 * and is rejected (scratch patch: largest |A| 0.035 Å).
 *
 * Whatever the fix, a refine must not return an amplitude larger than the
 * cell: no atom of a 5.5 × 7.8 × 5.5 Å cell is displaced by 1 Å here.
 */

const CIF = `data_SrTiO3_synthetic
_cell_length_a 3.905
_cell_length_b 3.905
_cell_length_c 3.905
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P m -3 m'
_symmetry_Int_Tables_number 221
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_B_iso_or_equiv
Sr Sr 0 0 0 1 0.6
Ti Ti 0.5 0.5 0.5 1 0.4
O O 0 0.5 0.5 1 0.8
`;

/** #159's G(r) file: Gaussians (σ = 0.1 Å, height n/d) at SrTiO₃'s first six distances, on −0.3·r·e^(−r/10). */
function syntheticGr(): string {
  const peaks: readonly (readonly [number, number])[] = [[1.95, 6], [2.76, 12], [3.38, 8], [3.905, 6], [4.37, 24], [5.52, 12]];
  const lines = ["# synthetic G(r), not measured data"];
  for (let r = 1.0; r <= 20.0001; r += 0.01) {
    const g = peaks.reduce((t, [d, n]) => t + (Math.exp(-((r - d) ** 2) / (2 * 0.01)) * n) / d, 0) - 0.3 * r * Math.exp(-r / 10);
    lines.push(`${r.toFixed(3)} ${g.toFixed(6)}`);
  }
  return lines.join("\n") + "\n";
}

describe("an activated Pnma child refined with every mode free does not run away (THY-70)", () => {
  // About 10 s: the 2×2×2 subgroup listing and a 30-cycle fit over 1.5–20 Å.
  it("keeps every mode amplitude below 1 Å", { timeout: 120_000 }, async () => {
    const structure = parseCif(CIF, "sto");
    const pattern = parsePdfData(syntheticGr(), { id: "sto-pdf", filename: "SrTiO3_synthetic.gr" });
    expect(pattern.scatteringType).toBe("xray");
    const page = pdfPage(structure, pattern);
    expect(page.fitRange).toEqual({ min: 1.5, max: 20 });

    const listing = await listSubgroups(structure, parseBound("2×2×2")!);
    const row = queryGroups(listing.rows, { name: "Pnma" })[0]!.group.variants[0]!;
    const activated = activationOf(page, row.action);
    const modeIds = liveStateOf(activated.model, { busy: false }).parameters.filter((p) => p.kind === "positionShift").map((p) => p.id);
    expect(modeIds).toHaveLength(7);
    const freed = withFixed(activated.model, modeIds.map((id) => ({ id, fixed: false })));

    const fit = await pdfFit(new ComputeClient(), freed);
    const after = liveStateOf(withFit(freed, fit), { busy: false }).parameters.filter((p) => p.kind === "positionShift");
    const largest = Math.max(...after.map((p) => Math.abs(p.value)));
    // main: 72 036.6 Å (mode_5, M irrep 7), Rw 99.7 → 68.9 %, "converged after 16 iteration(s)".
    expect(largest).toBeLessThan(1);
    // No cycle of the fit moved an atom far (THY-128): the result carries no such warning.
    expect(fit.result.diagnostics!.largeAtomMoves).toBeUndefined();
  });
});
