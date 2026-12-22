/**
 * Task 033, the owner's rule of 2026-12-22: the magnetic panel's k against the
 * magnetic file's. An untyped panel takes the file's; a typed k that is not the
 * file's refuses the supercell fit and the combined file, with the reason; the
 * merge itself (the page's fit, its combined file, MCP's merge_magnetic_supercell)
 * refuses a k that is not the file's. Invented reflections.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { Vec3 } from "@/core/math/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mergeToMagneticSupercell } from "@/core/magnetic/magneticSupercell";
import { merge_magnetic_supercell } from "@/mcp/tools";
import { NO_K, supercellK } from "@/app/intExport";
import { magneticSupercellOf, singleCrystalPage } from "@/app/singleCrystalPage";

const structure = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
} as unknown as StructureModel;
const radiation = { kind: "neutron" as const, wavelength: 1.5 };
const nuclear: SingleCrystalDataset = { id: "n", name: "n", radiation, reflections: [{ h: 1, k: 0, l: 0, iObs: 100, sigma: 1 }, { h: 0, k: 1, l: 1, iObs: 80, sigma: 1 }] };
/** A magnetic file of fundamentals with its one k, as a .int of one vector gives it. */
const magnetic: SingleCrystalDataset = { id: "m", name: "m", radiation, propagation: [0, 0, 0.5], reflections: [{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }] };
const REFUSED = "The magnetic file gives k = (0, 0, 0.5); the panel has (0, 0, 0.25). The fit and the combined file need one k: type the file's in the panel, or clear the panel to take it.";
const MERGE_REFUSED = "The magnetic file gives k = (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its reflections are satellites of the file's k. Build the supercell for that k.";

describe("task 033: the magnetic file's k against the panel's", () => {
  it("the panel's k: untyped, the file's; typed and the same, it; typed and another, refused; neither, asked for", () => {
    expect(supercellK(magnetic, ["", "", ""])).toEqual({ k: [0, 0, 0.5] });
    expect(supercellK(magnetic, ["0", "0", "1/2"])).toEqual({ k: [0, 0, 0.5] });
    expect(supercellK(magnetic, ["0", "0", "1/4"])).toEqual({ refused: REFUSED });
    expect(supercellK({ ...magnetic, propagation: undefined } as SingleCrystalDataset, ["0", "0", "1/4"])).toEqual({ k: [0, 0, 0.25] });
    expect(supercellK({ ...magnetic, propagation: undefined } as SingleCrystalDataset, ["", "", ""])).toEqual({ refused: NO_K });
  });

  it("the merge refuses a k that is not the file's: the combined file, MCP, and the supercell fit", () => {
    const other: Vec3 = [0, 0, 0.25];
    expect(() => mergeToMagneticSupercell(nuclear, magnetic, other)).toThrow(MERGE_REFUSED);
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: magnetic, k: other })).toThrow(MERGE_REFUSED);
    const page = singleCrystalPage(structure, nuclear);
    expect(() => magneticSupercellOf(page, magnetic, { k: other, ions: [{ site: "Mn1", direction: [0, 0, 1], phase: 0 }], moment: 1 })).toThrow(MERGE_REFUSED);
    // The file's k: merged as before.
    expect(mergeToMagneticSupercell(nuclear, magnetic, [0, 0, 0.5]).dataset.reflections).toHaveLength(3);
  });
});
