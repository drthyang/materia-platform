/**
 * Task 033, the owner's rule of 2026-12-22: the magnetic panel's k against the
 * magnetic file's. An untyped panel takes the file's; a typed k that is not the
 * file's refuses the supercell fit and the combined file, with the reason; the
 * merge itself (the page's fit, its combined file, MCP's merge_magnetic_supercell)
 * refuses a k that is not the file's. Review round 1: a file's 0.3333 is ⅓; a
 * panel partly typed is asked again; the file's k list and an integer k; one
 * formatting; Back after the panel filled itself in. Review round 2: one rule
 * reads a written k (and a satellite's indices) as a fraction; the exact k moves
 * the moments; where the panel's k came from; a whole-number k in a centred
 * cell; one formatting in the satellites' refusals. Invented reflections.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { mergeToMagneticSupercell } from "@/core/magnetic/magneticSupercell";
import { recordStep } from "@/core/project/history";
import { merge_magnetic_supercell } from "@/mcp/tools";
import { kTextOnFile, NO_K, supercellK } from "@/app/intExport";
import { kFraction } from "@/core/magnetic/propagation";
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
    // MCP's merge knows no cell: round 2 (item 4) words it so.
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: integer, k: k(0, 0, 1) })).toThrow("k = (0, 0, 1) is a whole-number k: refused.");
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

describe("task 033, review round 2", () => {
  const read = (w: string | number): number | string => { const r = kFraction(w); return "value" in r ? r.value : r.refused; };

  it("1: one rule reads a written k: a decimal is the fraction (q ≤ 12) that rounds to it at its decimals, a fraction itself, anything else refused", () => {
    for (const [w, v] of [["0.1667", 1 / 6], ["0.333", 1 / 3], ["0.3333", 1 / 3], ["0.33333", 1 / 3], ["0.1666667", 1 / 6], ["0.3", 0.3], ["1/4", 0.25], ["2/6", 1 / 3]] as const) expect(read(w), w).toBe(v);
    expect(read("0.50001")).toBe("0.50001 is no fraction p/q with q ≤ 12 at the 5 decimals it is written with, and the magnetic supercell is built for a commensurate k.");
    for (const w of ["50001/100000", "1/10001"]) expect(read(w), w).toBe(`${w} is no fraction p/q with q ≤ 12, and the magnetic supercell is built for a commensurate k.`);
    // The panel, the file and the merge read by it.
    const sixth: SingleCrystalDataset = { ...magnetic, propagation: [0, 0, 0.1667] };
    expect(supercellK(sixth, ["", "", ""])).toEqual({ k: [0, 0, 1 / 6] });
    expect(supercellK(sixth, ["0", "0", "1/6"])).toEqual({ k: [0, 0, 1 / 6] });
    expect(supercellK(withoutK, ["0", "0", "0.50001"])).toEqual({ refused: "k = (0, 0, 0.50001): 0.50001 is no fraction p/q with q ≤ 12 at the 5 decimals it is written with, and the magnetic supercell is built for a commensurate k." });
    expect(supercellK(withoutK, ["0", "0", "50001/100000"])).toHaveProperty("refused");
    expect(supercellK(withoutK, ["0", "0", "1/10001"])).toHaveProperty("refused");
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: withoutK, k: k(0, 0, 0.50001) })).toThrow("k = (0, 0, 0.50001): 0.50001 is no fraction");
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: sixth, k: k(0, 0, 0.1667) })).not.toThrow();
    // A satellite at its real indices, written with four decimals, merges for k = ⅓.
    const satellite: SingleCrystalDataset = { ...withoutK, reflections: [{ h: 1, k: 0, l: 0.3333, iObs: 10, sigma: 1 }] };
    const merged = merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: satellite, k: k(0, 0, 1 / 3) }).dataset.reflections.at(-1)!;
    expect([merged.h, merged.k, merged.l]).toEqual([1, 0, 1]);
  });

  it("2: the moments are modulated by the exact fraction: a written 0.3333 gives cos(2π/3) = −0.5 in the next cell", () => {
    const page = singleCrystalPage(structure, nuclear);
    const fit = magneticSupercellOf(page, withoutK, { k: k(0, 0, 0.3333), ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1 });
    const next = fit.bindings.find((b) => b.targetKey === "Mn1_1_001")!;
    expect(next.momentBasis![2]).toBeCloseTo(-0.5, 12);
  });

  it("3: any edit makes the panel typed; on opening, a panel that is the file's k counts as taken from it", () => {
    // Opening a page whose panel holds the file's k: a second file replaces it.
    const opened = kTextOnFile(["0", "0", "0.5"], null, [0, 0, 0.5], true);
    expect(opened).toEqual({ text: ["0", "0", "0.5"], filled: ["0", "0", "0.5"] });
    expect(kTextOnFile(opened.text, opened.filled, [0, 0, 0.25]).text).toEqual(["0", "0", "0.25"]);
    // As typed the same k (1/2 for a file's 0.5), likewise; another typed k stays typed.
    expect(kTextOnFile(["0", "0", "1/2"], null, [0, 0, 0.5], true).filled).toEqual(["0", "0", "1/2"]);
    expect(kTextOnFile(["0", "0", "1/4"], null, [0, 0, 0.5], true)).toEqual({ text: ["0", "0", "1/4"], filled: null });
    // Opening a blank panel fills it, as before.
    expect(kTextOnFile(["", "", ""], null, [0, 0, 0.5], true).text).toEqual(["0", "0", "0.5"]);
    // Filled 0.5, typed 0.25, typed 0.5 again: an edit (the page forgets the fill), so a file of 0.25 leaves the typed 0.5.
    expect(kTextOnFile(["0", "0", "0.5"], null, [0, 0, 0.25]).text).toEqual(["0", "0", "0.5"]);
  });

  it("4: a whole-number k: a reciprocal lattice vector of this cell, an order of a centred cell not modelled yet, or, with no cell, a whole-number k", () => {
    const integer: SingleCrystalDataset = { ...withoutK, reflections: [{ h: 1, k: 0, l: 0, iObs: 10, sigma: 1 }] };
    const merge = (kv: [number, number, number], centrings?: [number, number, number][]): unknown => mergeToMagneticSupercell(nuclear, integer, kv, undefined, undefined, centrings);
    const I: [number, number, number][] = [[0.5, 0.5, 0.5]];
    const C: [number, number, number][] = [[0.5, 0.5, 0]];
    expect(() => merge(k(0, 0, 1))).toThrow("k = (0, 0, 1) is a whole-number k: refused.");
    for (const [kv, centrings] of [[k(0, 0, 1), []], [k(1, 1, 0), I], [k(0, 0, 1), C]] as const) expect(() => merge(kv, [...centrings]), `${kv}`).toThrow(`k = (${kv.join(", ")}) is a reciprocal lattice vector of this cell: its satellites fall on the nuclear reflections, and there is no magnetic supercell to build for it.`);
    for (const [kv, centrings] of [[k(0, 0, 1), I], [k(1, 0, 0), C]] as const) expect(() => merge(kv, [...centrings]), `${kv}`).toThrow(`k = (${kv.join(", ")}) on this centred cell describes an order the supercell fit does not model yet: refused.`);
    // The page's fit knows the cell: an I cell, k = (0, 0, 1).
    const bodyCentred = { ...structure, spaceGroup: { hermannMauguin: "I 1", operations: [parseSymmetryOperation("x,y,z"), parseSymmetryOperation("x+1/2,y+1/2,z+1/2")] } } as unknown as StructureModel;
    expect(() => magneticSupercellOf(singleCrystalPage(bodyCentred, nuclear), integer, { k: k(0, 0, 1), ions: [{ site: "Mn1", direction: [0, 0, 1] }], moment: 1 })).toThrow("k = (0, 0, 1) on this centred cell describes an order the supercell fit does not model yet: refused.");
  });

  it("5: the satellites' refusals print k as the panel does", () => {
    const off: SingleCrystalDataset = { ...withoutK, reflections: [{ h: 1, k: 0, l: 0.25, iObs: 10, sigma: 1 }] };
    expect(() => merge_magnetic_supercell({ nuclearDataset: nuclear, magneticDataset: off, k: k(0, 0, 1 / 3) })).toThrow("(1, 0, 0.25) is not a satellite of k = (0, 0, 0.3333333333), and the supercell");
  });
});
