/**
 * Task 033, the owner's rule of 2026-12-22: the magnetic panel's k against the
 * magnetic file's. An untyped panel takes the file's; a typed k that is not the
 * file's refuses the supercell fit and the combined file, with the reason; the
 * merge itself (the page's fit, its combined file, MCP's merge_magnetic_supercell)
 * refuses a k that is not the file's. Review round 1: a file's 0.3333 is ⅓; a
 * panel partly typed is asked again; the file's k list and an integer k; one
 * formatting; Back after the panel filled itself in. Invented reflections.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mergeToMagneticSupercell } from "@/core/magnetic/magneticSupercell";
import { recordStep } from "@/core/project/history";
import { merge_magnetic_supercell } from "@/mcp/tools";
import { kTextOnFile, NO_K, supercellK } from "@/app/intExport";
import { NEW_MODULATED } from "@/app/projectIo";
import { isCurrentStep, openStep } from "@/app/openedStep";
import { magneticSupercellOf, singleCrystalPage, workspaceOf } from "@/app/singleCrystalPage";

const structure = {
  id: "s", name: "s", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Mn1", element: "Mn", position: [0.1, 0.2, 0.3], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
} as unknown as StructureModel;
const radiation = { kind: "neutron" as const, wavelength: 1.5 };
const nuclear: SingleCrystalDataset = { id: "n", name: "n", radiation, reflections: [{ h: 1, k: 0, l: 0, iObs: 100, sigma: 1 }, { h: 0, k: 1, l: 1, iObs: 80, sigma: 1 }] };
/** A magnetic file of fundamentals with its one k, as a .int of one vector gives it. */
const magnetic: SingleCrystalDataset = { id: "m", name: "m", radiation, propagation: [0, 0, 0.5], reflections: [{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }] };
const { propagation: _k, ...noK } = magnetic;
const withoutK: SingleCrystalDataset = noK;
const REFUSED = "The magnetic file gives k = (0, 0, 0.5); the panel has (0, 0, 0.25). The fit and the combined file need one k: type the file's in the panel, or clear the panel to take it.";
const MERGE_REFUSED = "The magnetic file gives k = (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its reflections are satellites of the file's k. Build the supercell for that k.";
const k = (a: number, b: number, c: number): [number, number, number] => [a, b, c];

describe("task 033: the magnetic file's k against the panel's", () => {
  it("the panel's k: untyped, the file's; typed and the same, it; typed and another, refused; neither, asked for", () => {
    expect(supercellK(magnetic, ["", "", ""])).toEqual({ k: [0, 0, 0.5] });
    expect(supercellK(magnetic, ["0", "0", "1/2"])).toEqual({ k: [0, 0, 0.5] });
    expect(supercellK(magnetic, ["0", "0", "1/4"])).toEqual({ refused: REFUSED });
    expect(supercellK(withoutK, ["0", "0", "1/4"])).toEqual({ k: [0, 0, 0.25] });
    expect(supercellK(withoutK, ["", "", ""])).toEqual({ refused: NO_K });
  });

  it("the merge refuses a k that is not the file's: the combined file, MCP, and the supercell fit", () => {
    expect(() => mergeToMagneticSupercell(nuclear, magnetic, k(0, 0, 0.25))).toThrow(MERGE_REFUSED);
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: magnetic, k: k(0, 0, 0.25) })).toThrow(MERGE_REFUSED);
    const page = singleCrystalPage(structure, nuclear);
    expect(() => magneticSupercellOf(page, magnetic, { k: k(0, 0, 0.25), ions: [{ site: "Mn1", direction: [0, 0, 1], phase: 0 }], moment: 1 })).toThrow(MERGE_REFUSED);
    // The file's k: merged as before.
    expect(mergeToMagneticSupercell(nuclear, magnetic, k(0, 0, 0.5)).dataset.reflections).toHaveLength(3);
  });
});

describe("task 033, review round 1", () => {
  it("2: a file's k written with four digits (0.3333) is ⅓: a typed 1/3 is the same k, on the page and in the merge, and ⅓ is used exactly", () => {
    const third: SingleCrystalDataset = { ...magnetic, propagation: [0, 0, 0.3333] };
    expect(supercellK(third, ["0", "0", "1/3"])).toEqual({ k: [0, 0, 1 / 3] });
    expect(supercellK(third, ["", "", ""])).toEqual({ k: [0, 0, 1 / 3] });
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: third, k: k(0, 0, 1 / 3) })).not.toThrow();
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: { ...magnetic, propagation: [0, 0, 0.33333] }, k: k(0, 0, 1 / 3) })).not.toThrow();
  });

  it("3: a panel partly typed, or not a number, takes no k from the file: it is asked again", () => {
    const again = `${NO_K} Or clear the panel to take the magnetic file's, k = (0, 0, 0.5).`;
    for (const text of [["1", "", "1/4"], ["0", "0", "banana"], ["0", "0", "x"]] as [string, string, string][]) expect(supercellK(magnetic, text), text.join(" ")).toEqual({ refused: again });
    expect(supercellK(withoutK, ["1", "", "1/4"])).toEqual({ refused: NO_K });
  });

  it("4: the merge reads the file's k list, and refuses an integer k", () => {
    const listed: SingleCrystalDataset = { ...withoutK, kVectors: [[0, 0, 0.5]] };
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: listed, k: k(0, 0, 0.25) })).toThrow("The magnetic file's k list is (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.25): its reflections are satellites of those. Build the supercell for one of them.");
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: listed, k: k(0, 0, 0.5) })).not.toThrow();
    const integer: SingleCrystalDataset = { ...withoutK, kVectors: [[0, 0, 1]], reflections: [{ h: 1, k: 0, l: 1, iObs: 10, sigma: 1 }] };
    for (const asked of [k(0, 0, 1), k(0, 0, 0.5)]) expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: integer, k: asked })).toThrow();
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: integer, k: k(0, 0, 1) })).toThrow("k = (0, 0, 1) is a reciprocal lattice vector: its satellites fall on the nuclear reflections, and there is no magnetic supercell to build for it.");
  });

  it("5: one formatting, the panel's, in the merge's refusal too: ⅓ as 0.3333333333", () => {
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: magnetic, k: k(0, 0, 1 / 3) })).toThrow("The magnetic file gives k = (0, 0, 0.5), and the supercell was asked for k = (0, 0, 0.3333333333): its reflections are satellites of the file's k. Build the supercell for that k.");
  });

  it("6: Back after the panel filled in the file's k sees the step, not an edit; an untouched fill follows a second file, a typed k does not", () => {
    const page = singleCrystalPage(structure, nuclear);
    for (const modulated of [NEW_MODULATED, null]) {
      const saved = workspaceOf(page, { magneticDataset: magnetic, modulated: NEW_MODULATED });
      const ws = modulated ? saved : (({ modulated: _m, ...rest }) => rest)(saved);
      const history = recordStep(null, { structures: [structure], workspace: ws, kind: "refine", label: "Refine" });
      const { snapshot } = openStep(history, history.current);
      // The page as it shows the step: the panel filled with the file's k by itself.
      const live = workspaceOf(singleCrystalPage(structure, nuclear, { restore: snapshot.workspace as never }), { magneticDataset: magnetic, modulated: { ...NEW_MODULATED, kText: ["0", "0", "0.5"] } });
      expect(isCurrentStep(history, { structures: snapshot.structures, workspace: live }), modulated ? "blank k" : "no panel saved").toBe(true);
    }
    // The second file's k replaces the panel's own fill; a k the user typed stays.
    const first = kTextOnFile(["", "", ""], null, [0, 0, 0.5]);
    expect(first).toEqual({ text: ["0", "0", "0.5"], filled: ["0", "0", "0.5"] });
    expect(kTextOnFile(first.text, first.filled, [0, 0, 0.25]).text).toEqual(["0", "0", "0.25"]);
    expect(kTextOnFile(["0", "0", "1/4"], first.filled, [0, 0, 0.5]).text).toEqual(["0", "0", "1/4"]);
  });
});
