/**
 * An opened project keeps an atom at 0.333, 0.667 where it was saved
 * (snapOnOpen.ts): its occupancy, rows, modes and moments were made for that
 * position. A site within 1e-3 of its special position is still placed.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { magneticStructureFactor } from "@/core/magnetic/structureFactor";
import { keptPositions } from "@/core/crystal/specialPositions";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import type { StructureModel } from "@/core/crystal/types";
import type { Vec3 } from "@/core/math/types";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import type { PdfPattern, PowderPattern } from "@/core/diffraction/types";
import { parseProject, serializeProject } from "@/core/project/io";
import { recordStep } from "@/core/project/history";
import type { PdfWorkspace, PowderWorkspace, SingleCrystalWorkspace, Workspace } from "@/core/project/types";
import { factorGroup } from "@/core/crystal/irreps/factorGroup";
import { realiseChild } from "@/core/crystal/irreps/realisation";
import { DEFAULT_SUPERCELL } from "@/core/crystal/irreps/supercell";
import { supercellSubgroups } from "@/core/crystal/irreps/supercellLattice";
import { parseCifWithSnaps } from "@/parsers/cif";
import { parseShelxIns } from "@/parsers/shelxIns";
import { openStep } from "@/app/openedStep";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import * as Pdf from "@/app/pdfPage";
import * as Powder from "@/app/powderPage";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";
import { powderWorkspaceFrom, projectFileFor, sessionFromPowderWorkspace } from "@/app/projectIo";
import * as Crystal from "@/app/singleCrystalPage";
import { keptNote, nearNote, noticeAtStep, siteNotes } from "@/app/snapNote";
import { leftNearSpecial, snapProjectStructures } from "@/app/snapOnOpen";

const cif = (x: string, y: string, z = "0.25", group = "P -3 m 1"): string => `data_x
_cell_length_a 4
_cell_length_b 4
_cell_length_c 6
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_H-M_alt '${group}'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_U_iso_or_equiv
Fe1 Fe ${x} ${y} ${z} 0.005
Mg1 Mg 0 0 0 0.005
`;
/** The same structure as SHELX writes it: Fe1 on 2d, sof 2/12; `x` may tie it to a free variable. */
const ins = (x: string, fvar = "1"): string =>
  `TITL x\nCELL 0.71073 4 4 6 90 90 120\nZERR 1 0 0 0 0 0 0\nLATT 1\nSYMM -Y,X-Y,Z\nSYMM -X+Y,-X,Z\nSYMM Y,X,-Z\nSYMM X-Y,-Y,-Z\nSYMM -X,-X+Y,-Z\nSFAC FE MG\nUNIT 2 1\nFVAR ${fvar}\nFE1 1 ${x} 0.667 0.25 10.166667 0.005\nMG1 2 10 10 10 10.083333 0.005\nHKLF 4\nEND\n`;
const exact = parseCifWithSnaps(cif("1/3", "2/3"), "s").structure;
/** Fe1 as an earlier version stored it. */
const saved = (occupancy = 1, adp?: StructureModel["sites"][number]["adp"]): StructureModel => ({ ...exact, sites: exact.sites.map((s, i) => (i === 0 ? { ...s, position: [0.333, 0.667, 0.25], occupancy, ...(adp ? { adp } : {}) } : s)) });
const f2 = (s: StructureModel, h: number, k: number, l: number): number => nuclearStructureFactorSquared(s, { kind: "neutron", wavelength: 1 }, h, k, l);

const pattern: PowderPattern = { id: "d", name: "d", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 }, points: Array.from({ length: 300 }, (_, i) => ({ x: 20 + 0.2 * i, yObs: 100, sigma: 10 })) };
const gr: PdfPattern = { id: "g", name: "g", scatteringType: "neutron", points: Array.from({ length: 200 }, (_, i) => ({ r: 1 + 0.05 * i, gObs: Math.sin(i / 7) })) };
const reflections = [[0, 0, 1], [0, 0, 2], [1, 0, 0], [1, 0, 1], [1, 1, 0], [2, 0, 1]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 50, sigma: 2 }));
const powderSession = (s: StructureModel) => Powder.withPattern(Powder.withStructure(Powder.emptyPage(), s), pattern, { name: "d", text: "" }).session;
const powderWorkspace = (session: ReturnType<typeof powderSession>): PowderWorkspace => powderWorkspaceFrom(session, null, DEFAULT_INSTRUMENT, false, { fitRange: null, displayUnit: null, manualPeakD: [] });
const crystalWorkspace = (m: Crystal.SingleCrystalPageModel): SingleCrystalWorkspace => Crystal.workspaceOf(m, { modulated: { kText: ["0", "0", "0"], ionState: {}, moment: 1, seed: 1, restarts: 8 } });

/** The project written, read and opened as App.openProjectText does. */
function reopen(s: StructureModel, ws: Workspace) {
  const file = parseProject(serializeProject(projectFileFor({ structures: [s], workspace: ws, title: "t" })));
  const { structures, snapped } = snapProjectStructures(file.structures, file.workspace);
  return { structures, snapped, ...reopenedWorkspace(structures, file.workspace, file.structures) };
}
/** Values on the shift rows of Fe1: x − y and z. */
const SHIFTS = [0.002, 0.003];
const shifted = <P extends { readonly id: string; readonly value: number }>(rows: readonly P[], starts: string): P[] => {
  let i = 0;
  return rows.map((p) => (p.id.startsWith(starts) && i < SHIFTS.length ? { ...p, value: SHIFTS[i++]! } : p));
};
const valuesOf = (rows: readonly { readonly id: string; readonly label: string; readonly value: number }[]) => rows.map((p) => [p.id, p.label, p.value]);

describe("a project saved with an atom at 0.333, 0.667", () => {
  it("keeps the F² it was saved with: from a CIF (occupancy 1) and from a SHELX file (occupancy 1/3)", () => {
    for (const [occupancy, f002] of [[1, 2577.11], [1 / 3, 178.96]] as const) {
      const s = saved(occupancy);
      const open = reopen(s, powderWorkspace(powderSession(s)));
      expect(open.structures).toEqual([s]);
      expect(open.snapped).toEqual([]);
      expect(f2(open.structures[0]!, 0, 0, 2)).toBeCloseTo(f002, 2);
      expect(f2(open.structures[0]!, 1, 0, 0)).toBe(f2(s, 1, 0, 0));
    }
  });

  it("keeps every row of a powder", () => {
    const s = saved();
    const session = powderSession(s);
    const params = shifted(session.powderParams, "pos_Fe1");
    expect(params.filter((p) => SHIFTS.includes(p.value))).toHaveLength(2);
    const open = reopen(s, powderWorkspace({ ...session, powderParams: params }));
    expect(valuesOf(sessionFromPowderWorkspace(open.workspace as PowderWorkspace, open.structures).session.powderParams)).toEqual(valuesOf(params));
  });

  it("keeps the shifts and U of a single crystal on their own rows", () => {
    const s = saved(1, { kind: "anisotropic", uAniso: [0.005, 0.005, 0.008, 0.0025, 0, 0] });
    const page = Crystal.singleCrystalPage(s, { id: "d", name: "d", radiation: { kind: "neutron", wavelength: 1.1 }, reflections });
    const m = { ...page, params: shifted(page.params, "pos_Fe1") };
    expect(m.params.filter((p) => SHIFTS.includes(p.value))).toHaveLength(2);
    const open = reopen(s, crystalWorkspace(m));
    const again = Crystal.singleCrystalPage(open.structures[0]!, (open.workspace as SingleCrystalWorkspace).dataset, { restore: open.workspace as SingleCrystalWorkspace });
    expect(valuesOf(again.params)).toEqual(valuesOf(m.params));
  });

  it("keeps the shifts and U of a PDF on their own rows, atomic and as symmetry modes", () => {
    const s = saved(1, { kind: "anisotropic", uAniso: [0.005, 0.005, 0.008, 0.0025, 0, 0] });
    const page = Pdf.pdfPage(s, gr);
    const modes = Pdf.withPositionMode(page, "irreps");
    for (const [m, starts] of [[page, "pos_Fe1"], [modes, "mode_"]] as const) {
      const edited = { ...m, params: shifted(m.params, starts) };
      expect(edited.params.filter((p) => SHIFTS.includes(p.value))).toHaveLength(2);
      const open = reopen(s, Pdf.workspaceOf(edited));
      const again = Pdf.pdfPage(open.structures[0]!, gr, { restore: open.workspace as PdfWorkspace });
      expect(valuesOf(again.params)).toEqual(valuesOf(edited.params));
      expect(open.note).toBeNull();
    }
  });

  it("keeps the six moments of a P1 magnetic model on six atoms", () => {
    const s = saved();
    const model = buildMagneticModel(s, [0, 0, 0], ["Fe1"], [s.spaceGroup.operations[0]!], { moment: 2 });
    expect(model.magnetic.moments).toHaveLength(6);
    const session = powderSession(s);
    const open = reopen(s, powderWorkspace({ ...session, magnetic: model.magnetic, powderParams: [...session.powderParams, ...model.params], powderBindings: [...session.powderBindings, ...model.bindings] }));
    const { session: r } = sessionFromPowderWorkspace(open.workspace as PowderWorkspace, open.structures);
    const magnetic = applyMagneticMoments(r.magnetic!, r.powderBindings, Object.fromEntries(r.powderParams.map((p) => [p.id, p.value])));
    for (const [h, k, l] of [[1, 0, 0], [0, 0, 1], [1, 0, 1]] as const) expect(magneticStructureFactor(r.structure, magnetic, h, k, l).squared).toBeCloseTo(magneticStructureFactor(s, model.magnetic, h, k, l).squared, 9);
  });

  it("opens a history step as saved too", () => {
    const s = saved(1 / 3);
    const history = recordStep(null, { structures: [s], workspace: powderWorkspace(powderSession(s)), kind: "load", label: "Loaded" });
    expect(openStep(history, history.current).snapshot.structures).toEqual([s]);
  });

  it("gives supercell children with the atoms the parent counts", () => {
    // The engine reads the parent as the page does: 6 atoms of a third, not 2.
    const parent = saved(1 / 3);
    const group = factorGroup(parent.spaceGroup.operations, DEFAULT_SUPERCELL);
    const cls = supercellSubgroups(group, { maxIndex: 4 }).classes.find((c) => c.identity && c.index.k === 2)!;
    expect(realiseChild(parent, group, cls.elements, cls.identity!).atoms).toHaveLength(2 * (6 + 1));
  });

  it("still places a site within 1e-3, and leaves the others' lines as they were", () => {
    const s = { ...saved(), sites: saved().sites.map((q, i) => (i === 0 ? { ...q, position: [0.3333, 0.6667, 0.25] as Vec3 } : q)) };
    const open = reopen(s, powderWorkspace(powderSession(s)));
    expect(open.snapped.map((x) => x.label)).toEqual(["Fe1"]);
    expect(open.structures[0]!.sites[0]!.position).toEqual([1 / 3, 2 / 3, 0.25]);
    const { placed, ...left1 } = leftNearSpecial([s], open.structures, open.workspace);
    expect([placed, left1]).toEqual([open.snapped, { kept: [], near: [] }]);
    // Written with two decimals: only the 0.1 Å warning covers it.
    const two = { ...s, sites: s.sites.map((q, i) => (i === 0 ? { ...q, position: [0.33, 0.67, 0.25] as Vec3 } : q)) };
    const left = leftNearSpecial([two], [two], open.workspace);
    expect(left.kept).toEqual([]);
    expect(left.near.map((n) => n.label)).toEqual(["Fe1"]);
  });
});

describe("the line for the atoms that are not moved", () => {
  it("names the atom and both counts, and no atom gets two lines", () => {
    const s = saved();
    const { kept, near } = leftNearSpecial([s], [s], powderWorkspace(powderSession(s)));
    expect(keptNote(kept)).toBe("1 atom in this project is almost on a special position and is not moved onto it: Fe1 is counted 6 times in the cell (on the special position: 2). Replacing the structure with its file may place it, but the model then starts again from that file.");
    expect(nearNote(near)).toBeNull();
  });

  it("says how often the place it would go to is counted, and names no atom that would not be counted less often there", () => {
    const at = (group: string, position: Vec3): StructureModel => {
      const s = parseCifWithSnaps(cif("0", "0", "0", group), "s").structure;
      return { ...s, sites: [{ ...s.sites[0]!, position }] };
    };
    const counts = (group: string, position: Vec3) => keptPositions(at(group, position)).map((k) => [k.times, k.special]);
    // By the threefold axis of P3 no operation fixes a place in reach; in P6₃/mmc a mirror as good as the one it is near.
    for (const group of ["P 3", "P -3", "P 63/m", "R -3:H", "P 63/m m c"]) expect([group, counts(group, [0.3321, 0.667, 0.123])]).toEqual([group, []]);
    expect(counts("P 3", [0.333, 0.667, 0.123])).toEqual([[3, 1]]);
    expect(counts("P 6 m m", [0.998, 0.999, 0.123])).toEqual([]);
    expect(counts("P 6 m m", [0.001, 0.999, 0.123])).toEqual([[6, 1]]);
  });

  it("names at most six, phases and a PDF's local structure in order", () => {
    const s = saved();
    const local = { localStructure: { name: "l", structure: s, parameters: [], bindings: [] } };
    const two = leftNearSpecial([s, s], [s, s], { ...Pdf.workspaceOf(Pdf.pdfPage(s, gr)), ...local });
    expect(keptNote(two.kept)).toBe("3 atoms in this project are almost on a special position and are not moved onto it: Fe1 is counted 6 times in the cell (on the special position: 2); Fe1 6 (2); Fe1 (local structure) 6 (2). Replacing the structure with its file may place them, but the model then starts again from that file.");
    expect(keptNote(Array.from({ length: 8 }, (_, i) => ({ label: `O${i + 1}`, index: i, times: 12, special: 6 })))).toContain("; O6 12 (6); and 2 more. Replacing");
    expect(keptNote([])).toBeNull();
  });
});

describe("the count the line gives", () => {
  // Beside the fourfold axis of P4/mmm: four atoms as saved; the rule from before would put z on 1/2 and leave two.
  const tetragonal = parseCifWithSnaps(cif("0", "0", "0", "P 4/m m m").replace("_cell_angle_gamma 120", "_cell_angle_gamma 90"), "t").structure;
  const s: StructureModel = { ...tetragonal, sites: [{ ...tetragonal.sites[0]!, position: [0, 0.0009, 0.501] }] };

  it("is that of the position held: a PDF's local structure is not moved", () => {
    const ws = { ...Pdf.workspaceOf(Pdf.pdfPage(exact, gr)), localStructure: { name: "l", structure: s, parameters: [], bindings: [] } };
    const { kept } = leftNearSpecial([exact], [exact], ws);
    expect(kept).toEqual([{ label: "Fe1 (local structure)", index: 0, times: 4, special: 1 }]);
    expect(keptNote(kept)).toContain("Fe1 (local structure) is counted 4 times in the cell (on the special position: 1).");
  });

  it("and where the opening moves the atom, that of where it stands then", () => {
    const open = reopen(s, powderWorkspace(powderSession(s)));
    expect(open.structures[0]!.sites[0]!.position).not.toEqual(s.sites[0]!.position);
    const times = siteMultiplicity(open.structures[0]!.spaceGroup.operations, open.structures[0]!.sites[0]!.position);
    expect(leftNearSpecial([s], open.structures, open.workspace).kept.map((k) => [k.times, k.special])).toEqual(times > 1 ? [[times, 1]] : []);
  });
});

describe("a project of a grey magnetic group", () => {
  it("opens in seconds: Fd-3m, 3/8 3/8 3/8", () => {
    const cubic = parseCifWithSnaps(cif("0.375", "0.375", "0.375", "F d -3 m:2").replace("_cell_length_c 6", "_cell_length_c 4").replace("_cell_angle_gamma 120", "_cell_angle_gamma 90"), "c").structure;
    const grey: StructureModel = { ...cubic, spaceGroup: { ...cubic.spaceGroup, operations: cubic.spaceGroup.operations.flatMap((o) => [{ ...o, timeReversal: 1 as const }, { ...o, timeReversal: -1 as const }]) } };
    const ws = powderWorkspace(powderSession(cubic));
    const left = (s: StructureModel) => leftNearSpecial([s], [s], ws);
    // vitest's own limit cannot stop a search that does not end.
    expect(runInNewContext("f()", { f: () => left(grey) }, { timeout: 4000 })).toEqual(left(cubic));
  });
});

describe("beside a coordinate with four decimals", () => {
  const h = parseCifWithSnaps(cif("1/3", "2/3", "0.25", "P 63/m m c"), "h").structure;
  const at = (position: Vec3): StructureModel => ({ ...h, sites: h.sites.map((s, i) => (i === 0 ? { ...s, position } : s)) });

  it.each([[[0.333, 0.667, 0.0621], [0.333, 0.667, 0.0621], 12, 4], [[0.333, 0.667, 0.2496], [0.333, 0.667, 0.25], 6, 2]] as [Vec3, Vec3, number, number][])("%j opens as main opens it, and the line names it", (from, to, times, special) => {
    const s = at(from);
    const open = reopen(s, powderWorkspace(powderSession(s)));
    open.structures[0]!.sites[0]!.position.forEach((v, i) => expect(v).toBeCloseTo(to[i]!, 12));
    const left = leftNearSpecial([s], open.structures, open.workspace);
    expect(left.kept).toEqual([{ label: "Fe1", index: 0, times, special }]);
    expect(left.near).toEqual([]);
    // z alone may have moved: the atom is not said to be placed as well.
    expect(left.placed).toEqual([]);
  });

  it("an atom still off the position after its z moved gets the 0.1 Å warning alone, the others are placed", () => {
    const s = { ...at([0.33, 0.67, 0.2496]), sites: [at([0.33, 0.67, 0.2496]).sites[0]!, { ...h.sites[1]!, position: [0.3333, 0.6667, 0.75] as Vec3 }] };
    const open = reopen(s, powderWorkspace(powderSession(s)));
    expect(open.snapped.map((x) => x.label)).toEqual(["Fe1", "Mg1"]);
    const left = leftNearSpecial([s, s], [open.structures[0]!, open.structures[0]!], open.workspace);
    expect([left.kept, left.near, left.placed].map((l) => l.map((x) => x.label))).toEqual([[], ["Fe1", "Fe1"], ["Mg1", "Mg1"]]);
  });
});

describe("the line of a structure file's load", () => {
  it("one for an atom: warned about, or left as read, it is not called placed", () => {
    const read = parseCifWithSnaps(cif("0.33", "0.67", "0.2496", "P 63/m m c").replace("Mg1 Mg 0 0 0", "Mg1 Mg 0.3333 0.6667 0.75"));
    expect(read.snapped.map((s) => s.label)).toEqual(["Fe1", "Mg1"]);
    expect(siteNotes(read.structure, read.snapped, "x.cif")).toBe("Placed 1 site exactly on its special position (x.cif rounds it): Mg1 moved 0.00023 Å. 1 atom is almost on a special position: Fe1, 0.0400 Å from its own symmetry copy, is counted 6 times in the cell (on the special position: 2). Write its coordinates with more decimals, or ignore this if the atom is truly split.");
    const { structure, snapped, ...tied } = parseShelxIns(ins("21.0", "1 0.333"));
    expect(siteNotes(structure, snapped, "x.ins", tied)).toBe("Fe1 left as read: its coordinates are tied by a free variable.");
  });
});

describe("the notice at another step of the history", () => {
  it.each([
    ["the line of the replacement gives way to the step's", "OLD", "OLD", "NOW", "NOW"],
    ["the notes beside it stay", "Before. OLD After.", "OLD", "NOW", "Before. NOW After."],
    ["and stay alone where nothing holds", "OLD After.", "OLD", null, "After."],
    ["nothing holds, nothing else said", "OLD", "OLD", null, null],
    ["a line comes back beside another notice", "Else.", null, "NOW", "Else. NOW"],
    ["a dismissed line that still holds stays away", null, "OLD NOW", "NOW", null],
    ["another notice alone is left", "Else.", "OLD", null, "Else."],
  ])("%s", (_what, notice, shown, now, then) => {
    expect(noticeAtStep(notice, shown, now)).toBe(then);
  });
});

describe("the 0.1 Å warning for a PDF's local structure", () => {
  it("is given after the phases', and not twice for one atom", () => {
    const s = saved();
    const structure = { ...s, sites: [s.sites[0]!, { ...s.sites[1]!, position: [0.33, 0.67, 0.75] as Vec3 }] };
    const ws = { ...Pdf.workspaceOf(Pdf.pdfPage(exact, gr)), localStructure: { name: "l", structure, parameters: [], bindings: [] } };
    const left = leftNearSpecial([exact], [exact], ws);
    expect(left.kept.map((k) => k.label)).toEqual(["Fe1 (local structure)"]);
    expect(left.near.map((n) => [n.label, n.times, n.special])).toEqual([["Mg1 (local structure)", 6, 2]]);
  });
});

describe("a structure file loaded, saved and opened", () => {
  it.each([
    ["a CIF, 0.333 0.667", parseCifWithSnaps(cif("0.333", "0.667")).structure],
    ["a CIF, 0.333 0.667 0.2496", parseCifWithSnaps(cif("0.333", "0.667", "0.2496", "P 63/m m c")).structure],
    ["a SHELX file, 0.333 0.667", parseShelxIns(ins("0.333")).structure],
    ["a SHELX file, x tied by a free variable", parseShelxIns(ins("21.0", "1 0.333")).structure],
  ])("%s: the same atoms and F²", (_what, s) => {
    const open = reopen(s, powderWorkspace(powderSession(s)));
    expect(open.structures).toEqual([s]);
    expect(open.snapped).toEqual([]);
    expect(f2(open.structures[0]!, 0, 0, 2)).toBe(f2(s, 0, 0, 2));
  });
});
