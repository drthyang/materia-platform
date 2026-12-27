import { describe, expect, it } from "vitest";
import { buildSymmetryModes } from "@/core/crystal/distortionModes";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import type { AtomSite, StructureModel, TakenAsOneSite } from "@/core/crystal/types";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { fullprofBundle, gsas2Bundle, refinementBundle } from "@/core/export/bundle";
import { structureToCif } from "@/core/export/cif";
import { makeExamplePdfProject, makeExamplePowderProject, makeExampleProjects, makeExampleSingleCrystalProject } from "@/core/project/fixture";
import { recordStep } from "@/core/project/history";
import { parseProject, serializeProject } from "@/core/project/io";
import type { PdfWorkspace, PowderWorkspace, ProjectFile, SingleCrystalWorkspace, Workspace } from "@/core/project/types";
import { USER_TIE_GROUP } from "@/core/refinement/constraints";
import type { ParameterBinding, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { buildMultiPhasePdfSpec, buildPdfSpec } from "@/core/workflow/pdf";
import { buildSingleCrystalSpec } from "@/core/workflow/singleCrystalRefinement";
import { isCurrentStep, openSnapshot, openStep, untouched } from "@/app/openedStep";
import { pageView as pdfView, pdfguiBundleOf, pdfPage } from "@/app/pdfPage";
import { withBackgroundTerms } from "@/app/powderPage";
import { buildSpecFor, DEFAULT_INSTRUMENT, loadedSession } from "@/app/powderSession";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { executor, fakeHost, pdfPort, sessionPort, singleCrystalPort } from "@/testSupport/agentHeadless";
import { pageView as singleCrystalView, singleCrystalPage, withLoadedStructure, withReset } from "@/app/singleCrystalPage";

const atom = (label: string, x: number, bIso = 1): AtomSite => ({
  label, element: label.replace(/\d+$/, ""), position: [x, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso },
});
const structure: StructureModel = {
  id: "co", name: "CO", spaceGroup: buildSpaceGroup(1),
  cell: { a: 6, b: 6, c: 6, alpha: 90, beta: 90, gamma: 90 },
  sites: [atom("C1", 0), atom("O1", 1.25, 4)],
};
// Make the rows as the old grouping did, then write them with the actual coordinates.
const together = { ...structure, sites: [atom("C1", 0), atom("O1", 0, 4)] };
const lastResult: RefinementResult = {
  status: "converged", parameters: { B_C1: 1 }, esd: { B_C1: 0.1 }, agreement: { rFactor: 0.1 }, history: [],
};
const warning = "C1 and O1 were treated as one site by mistake when this project was saved.";
const reload = "Load the structure again and refit.";
const later = "C1 and O1 were treated as one site by mistake in an earlier save of this project.";

function rows(ws: Workspace, s: StructureModel, extra: StructureModel[] = []) {
  if (ws.technique === "singleCrystal") return buildSingleCrystalSpec(s, ws.dataset, { scale: 1, extinction: 0 });
  if (ws.technique === "pdf") return buildPdfSpec(s, ws.pattern);
  return buildSpecFor(s, extra, ws.pattern, ws.instrument, true, ws.backgroundTerms, ws.siteTies, "isotropic");
}

function open(file: ProjectFile) {
  const { snapshot, ...opening } = openSnapshot(parseProject(serializeProject(file)));
  return { ...snapshot, ...opening };
}

/** The project as saved again just after opening, with a fit made meanwhile when one is given. */
function savedAgain(file: ProjectFile, fit?: RefinementResult): ProjectFile {
  const { structures, workspace: opened, keepPowderRows } = open(file);
  const workspace = untouched(structures, opened, keepPowderRows);
  return { ...file, structures, workspace: { ...workspace, refinement: { ...workspace.refinement, ...(fit ? { lastResult: fit } : {}) } } as Workspace };
}

for (const file of makeExampleProjects()) {
  const ws = file.workspace;
  describe(ws.technique, () => {
    const { params, bindings } = rows(ws, together);
    const parameters = params.map((p) => p.id === "B_C1" ? { ...p, esd: 0.1 } : p);

    it("opens the example byte for byte", () => {
      const { structures, workspace, note } = open(file);
      expect(note).toBeNull();
      expect(serializeProject({ ...file, structures, workspace })).toBe(serializeProject(file));
    });

    it("handles parameter errors even without a saved fit", () => {
      const { note, workspace } = open({ ...file, structures: [structure], workspace: { ...ws, refinement: { parameters, bindings } } });
      expect(note).toBe(`${warning} ${reload}`);
      expect(workspace.refinement.parameters.find((p) => p.id === "B_C1")!.esd).toBe(ws.technique === "powder" ? 0.1 : undefined);
    });

    it("warns on opening the saved rows and returning to their step", () => {
      const workspace = { ...ws, refinement: { parameters, bindings, lastResult } };
      const old = { ...file, structures: [structure], workspace };
      expect(bindings.filter((b) => b.parameterId === "B_C1").map((b) => b.targetKey)).toEqual(["C1", "O1"]);
      if (ws.technique !== "singleCrystal") expect(params.find((p) => p.id === "occ_O1")).toMatchObject({ value: 0, expression: expect.stringContaining("occ_C1") });
      const opened = open(old);
      const powder = ws.technique === "powder";
      expect(opened.note).toBe(powder ? `${warning} ${reload}` : `${warning} Its last fit was cleared. ${reload}`);
      expect(opened.workspace.refinement.lastResult).toEqual(powder ? lastResult : undefined);
      expect(opened.workspace.refinement.parameters.find((p) => p.id === "B_C1")?.esd).toBe(powder ? 0.1 : undefined);
      expect(opened.workspace.refinement.parameters.map((p) => p.value)).toEqual(parameters.map((p) => p.value));
      const page = untouched(opened.structures, opened.workspace).refinement;
      expect(page.lastResult).toEqual(powder ? lastResult : undefined);
      expect(page.parameters.find((p) => p.id === "B_O1")?.value).toBe(powder ? undefined : 4);
      if (ws.technique !== "singleCrystal") expect(page.parameters.find((p) => p.id === "occ_O1")?.value).toBe(0);
      const history = recordStep(null, { ...old, kind: "open" });
      const step = openStep(history, history.current);
      expect(step.note).toBe(opened.note);
      expect(step.snapshot.workspace).toEqual(opened.workspace);
      expect(step.snapshot.structures).toEqual(opened.structures);
    });

    it("warns at each opening after a new fit, which stays", () => {
      const old = { ...file, structures: [structure], workspace: { ...ws, refinement: { parameters, bindings, lastResult } } };
      const kinds = ws.technique === "singleCrystal" ? ["position", "bIso"] : ["occupancy", "position", "bIso"];
      const mark = [{ labels: ["C1", "O1"], kinds: expect.arrayContaining(kinds) }];
      const fit = { ...lastResult, agreement: { rFactor: 0.05 } };
      let saved = savedAgain(old, fit);
      for (let opening = 0; opening < 3; opening++) {
        const opened = open(saved);
        expect(opened.structures[0]!.takenAsOneSite).toEqual(mark);
        // Powder keeps the wrong ties, so each opening finds them; the others say it from the mark.
        expect([opened.note, opened.reminder]).toEqual(ws.technique === "powder" ? [`${warning} ${reload}`, undefined] : [null, `${later} ${reload}`]);
        expect(opened.workspace.refinement.lastResult).toEqual(fit);
        saved = savedAgain(saved);
      }
      // A step taken from it opens the same, and is what the page shows.
      const history = recordStep(null, { ...saved, kind: "edit" });
      const step = openStep(history, history.current);
      expect(step.note).toBe(ws.technique === "powder" ? `${warning} ${reload}` : null);
      expect(isCurrentStep(history, { ...step.snapshot, workspace: untouched(step.snapshot.structures, step.snapshot.workspace, step.keepPowderRows) })).toBe(true);
    });

    it("repairs again a file that an older version tied again", () => {
      const mark = [{ labels: ["C1", "O1"], kinds: ["bIso"] }];
      const back = { ...file, structures: [{ ...structure, takenAsOneSite: mark }], workspace: { ...ws, refinement: { parameters, bindings, lastResult } } };
      const first = open({ ...back, structures: [structure] });
      const again = open(back);
      expect(again.note).toBe(first.note);
      expect(again.workspace).toEqual(first.workspace);
      expect(again.structures[0]!.takenAsOneSite).toHaveLength(1);
    });

    it("ignores a damaged mark", () => {
      const clean = { ...file, structures: [structure] };
      const spec = rows(ws, structure);
      const workspace = { ...ws, refinement: { parameters: spec.params, bindings: spec.bindings, lastResult } };
      for (const damaged of [null, 7, "C1", {}, [], [null], ["C1"], [{ labels: "C1" }], [{ labels: ["C1", 2], kinds: [] }], [{ labels: ["C1", "O1"] }], [{ labels: ["C1", "O1"], kinds: [] }], [{ labels: ["C1", "O1"], kinds: ["bISO", "?"] }]]) {
        const s = { ...structure, takenAsOneSite: damaged as unknown as TakenAsOneSite[] };
        const opened = open({ ...clean, structures: [s], workspace });
        expect([opened.note, opened.reminder], JSON.stringify(damaged)).toEqual([null, undefined]);
        expect(opened.workspace.refinement.lastResult).toEqual(lastResult);
        expect(opened.structures[0]!.takenAsOneSite ?? []).toEqual([]);
      }
      const good = { labels: ["C1", "O1"], kinds: ["later", "bIso"] };
      const opened = open({ ...clean, structures: [{ ...structure, takenAsOneSite: [null as unknown as TakenAsOneSite, good] }], workspace });
      expect(opened.reminder).toBe(`${later} ${reload}`);
      expect(opened.structures[0]!.takenAsOneSite).toEqual([good]);
    });
  });
}

const powder = makeExamplePowderProject();
const { params, bindings } = rows(powder.workspace, together);
const shared = { ...powder, structures: [structure], workspace: { ...powder.workspace, refinement: { parameters: params, bindings } } };

const alloys = {
  ...structure, id: "alloys", name: "Alloys", cell: { ...structure.cell, a: 4 },
  sites: [atom("Fe1", 0), atom("Co1", 0), atom("Ni2", 1.5), atom("Mn2", 1.5)]
    .map((site, i) => ({ ...site, occupancy: [0.6, 0.4, 0.7, 0.3][i]! })),
};
const oneSite = { ...alloys, sites: alloys.sites.map((site) => ({ ...site, position: [0, 0, 0] as const })) };

it.each([false, true])("keeps the saved powder rows and fit when one site was really two (second phase = %s)", (second) => {
  const spec = second ? rows(powder.workspace, structure, [oneSite]) : rows(powder.workspace, oneSite);
  const parameters = spec.params.map((p) => p.id.endsWith("occ_Co1") ? { ...p, fixed: false } : p);
  const workspace = { ...powder.workspace, refinement: { parameters, bindings: spec.bindings, lastResult } };
  const opened = open({ ...powder, structures: second ? [structure, alloys] : [alloys], workspace });
  const { session, result } = sessionFromPowderWorkspace(opened.workspace as PowderWorkspace, opened.structures, opened.keepPowderRows);
  expect(opened.note).toContain("Mn2");
  expect(session.powderParams).toEqual(parameters);
  expect(result).toEqual(lastResult);
});

it("adds the missing powder tie only for a genuine shared site, even when a step snaps the atoms together", () => {
  const parameters = params.map((p) => {
    if (p.id !== "occ_O1") return p;
    const { expression: _tie, ...row } = p;
    return { ...row, fixed: false, value: 1, initialValue: 1 };
  });
  const workspace = { ...powder.workspace, refinement: { parameters, bindings } };
  const opened = open({ ...powder, structures: [together], workspace });
  expect(opened.note).toBeNull();
  expect(untouched(opened.structures, opened.workspace, opened.keepPowderRows).refinement.parameters).toEqual(params);

  const s = { ...structure, spaceGroup: buildSpaceGroup(2), sites: [atom("C1", -0.0004), atom("O1", 1.0008)] };
  const history = recordStep(null, { ...powder, structures: [s], workspace, kind: "open" });
  const { snapshot, note, keepPowderRows } = openStep(history, history.current);
  expect(note).toBeNull();
  const page = untouched(snapshot.structures, snapshot.workspace, keepPowderRows);
  expect(page.refinement.parameters).toEqual(parameters);
  expect(isCurrentStep(history, { ...snapshot, workspace: page })).toBe(true);
});

it("names the whole occupancy group, including N1 whose occupancy follows C1 and O1", () => {
  const spec = rows(powder.workspace, { ...together, sites: [...together.sites, atom("N1", 0)] });
  const refinement = { parameters: spec.params.filter((p) => p.kind === "occupancy"), bindings: spec.bindings.filter((b) => b.kind === "occupancy") };
  const s = { ...structure, sites: [...structure.sites, atom("N1", 2)] };
  expect(open({ ...shared, structures: [s], workspace: { ...shared.workspace, refinement } }).note).toContain("C1, O1, and N1");
});

it.each(["bIso", "positionShift", "occupancy"])("recognises the old grouping from %s alone", (kind) => {
  const refinement = { parameters: params.filter((p) => p.kind === kind), bindings: bindings.filter((b) => b.kind === kind) };
  expect(open({ ...shared, workspace: { ...shared.workspace, refinement } }).note).toBe(`${warning} ${reload}`);
});

it("ignores a user's occupancy complement between independent sites", () => {
  const spec = rows(powder.workspace, structure);
  const parameters = spec.params.map((p) => p.id === "occ_O1" ? { ...params.find((q) => q.id === p.id)!, group: USER_TIE_GROUP } : p);
  expect(open({ ...shared, workspace: { ...shared.workspace, refinement: { parameters, bindings: spec.bindings } } }).note).toBeNull();
});

it.each([0, 2, -3.0009, 0.25])("ignores a real shared site or a pair the old rule would separate at x = %s", (x) => {
  expect(open({ ...shared, structures: [{ ...structure, sites: [atom("C1", 0), atom("O1", x)] }] }).note).toBeNull();
});

it("requires the old rule to match on every axis", () => {
  const s: StructureModel = { ...structure, sites: [atom("C1", 0), { ...atom("O1", 1.25), position: [1.25, 0.2, 0] }] };
  expect(open({ ...shared, structures: [s] }).note).toBeNull();
});

it("does not mistake riding hydrogens' shared B for a shared position", () => {
  const s: StructureModel = {
    ...structure, sites: [atom("C1", 0.5), atom("H1", 0), atom("H2", 1.25)],
    riding: ["H1", "H2"].map((site) => ({ site, parent: "C1", geometry: "free", uFactor: 1, uShared: "pair" })),
  };
  const spec = rows(powder.workspace, s);
  expect(spec.bindings.filter((b) => b.parameterId === "B_shared_pair")).toHaveLength(2);
  expect(open({ ...powder, structures: [s], workspace: { ...powder.workspace, refinement: { parameters: spec.params, bindings: spec.bindings } } }).note).toBeNull();
});

it("names only the affected phase, listing at most six of its atoms", () => {
  const sites = Array.from({ length: 8 }, (_, i) => atom(`C${i + 1}`, i ? 1 + i / 10 : 0));
  const second = { ...structure, id: "second", name: "Carbon", sites };
  const spec = rows(powder.workspace, structure, [{ ...second, sites: sites.map((s) => atom(s.label, 0)) }]);
  const workspace = { ...powder.workspace, refinement: { parameters: spec.params, bindings: spec.bindings } };
  const note = open({ ...powder, structures: [structure, second], workspace }).note;
  expect(note).toContain("Carbon");
  expect(note).toContain("C6, and 2 more");
  expect(note).not.toMatch(/C7|C8|O1/);
});

it("recognises shared moment rows but not an equal-magnitude constraint", () => {
  const s = { ...structure, sites: [atom("Fe1", 0), atom("Ni1", 1.25)] };
  const spec = rows(powder.workspace, s);
  for (const grouped of [true, false]) {
    const model = grouped ? { ...s, sites: [atom("Fe1", 0), atom("Ni1", 0)] } : s;
    const mag = buildMagneticModel(model, [0, 0, 0], ["Fe1", "Ni1"], s.spaceGroup.operations, { tieEqualMagnitude: "all" });
    const refinement = { parameters: [...spec.params, ...mag.params], bindings: [...spec.bindings, ...mag.bindings] };
    const workspace = { ...powder.workspace, magnetic: mag.magnetic, refinement };
    expect(open({ ...powder, structures: [s], workspace }).note).toBe(grouped ? `${warning.replace("C1 and O1", "Fe1 and Ni1")} ${reload}` : null);
  }
});

function tiedMoments(sites: AtomSite[], model = sites, k = 0) {
  const s = { ...structure, sites };
  const ws = { ...powder.workspace as PowderWorkspace, siteTies: { positions: false, adp: false } };
  const spec = rows(ws, s);
  const mag = buildMagneticModel({ ...s, sites: model }, [k, 0, 0], model.map((a) => a.label), s.spaceGroup.operations, { tieEqualMagnitude: "all" });
  const refinement = { parameters: [...spec.params, ...mag.params], bindings: [...spec.bindings, ...mag.bindings] };
  return open({ ...powder, structures: [s], workspace: { ...ws, magnetic: mag.magnetic, refinement } }).note;
}

it.each([true, false])("names just the shared moment site in a magnitude tie (reference = %s)", (reference) => {
  const sites = [atom("Fe1", 0), atom("Ni1", 1.25), atom("Co1", 0.5)];
  const pair = [atom("Fe1", 0), atom("Ni1", 0)];
  const co = atom("Co1", 0.5);
  expect(tiedMoments(sites, reference ? [...pair, co] : [co, ...pair])).toBe(`Fe1 and Ni1 were treated as one site by mistake when this project was saved. ${reload}`);
});

it("ignores equal magnitudes on both the cosine and quadrature rows", () => {
  const sites = [atom("Fe1", 0), atom("Co1", 1.25)];
  expect(tiedMoments(sites, sites, 0.25)).toBeNull();
});

it("keeps a magnitude partner separate from a real shared site", () => {
  expect(tiedMoments([atom("Fe1", 0), atom("Ni1", 2), atom("Co1", 1.25)])).toBeNull();
});

it("distinguishes a literal +1 in a magnitude partner's name from a group size", () => {
  const sites = [atom("Fe1", 0), { ...atom("Fe1", 1.25), label: "Fe1+1" }, atom("Co1", 0.5)];
  expect(tiedMoments(sites)).toBeNull();
  const grouped = [atom("Fe1", 0), { ...atom("Fe1", 0), label: "Fe1+1" }, atom("Co1", 0.5)];
  expect(tiedMoments(sites, grouped)).toContain("Fe1 and Fe1+1 were treated as one site");
});

const iron = (label: string) => ({ ...atom("Fe", 0.5), label });

it("stays silent when Fe+2 and Fe+1 could both give the size of the Fe group", () => {
  const sites = (x: number) => [iron("Fe+2"), atom("Fe", 0), { ...atom("Fe", x), label: "Fe+1" }];
  expect(tiedMoments(sites(1.25), sites(0))).toBeNull();
});

it("keeps a single-crystal fit when Fe+2 is a separate iron site", () => {
  const file = makeExampleSingleCrystalProject();
  const sites = [iron("Fe+2"), atom("Fe", 0), atom("Ni1", 0), atom("Fe2", 1.25)];
  const s = { ...structure, sites };
  const mag = buildMagneticModel(s, [0, 0, 0], sites.map((a) => a.label), s.spaceGroup.operations, { tieEqualMagnitude: true });
  const refinement = { parameters: mag.params, bindings: mag.bindings, lastResult };
  const workspace = { ...file.workspace, magnetic: mag.magnetic, refinement };
  const opened = open({ ...file, structures: [s], workspace });
  expect(opened.note).toBeNull();
  expect(opened.workspace.refinement.lastResult).toEqual(lastResult);
});

it.each([
  ["Fe+2", 1.25, 0.75, "Fe and Ni1 were treated as one site"],
  ["Fe+1", 0, 1.25, "Fe, Ni1, and Co1 were grouped into shared sites"],
] as const)("distinguishes %s from the shared Fe group", (label, ni, co, expected) => {
  const sites = [iron(label), atom("Fe", 0), atom("Ni1", ni), atom("Co1", co)];
  const model = sites.map((site) => site.position[0] === 1.25 ? atom(site.label, 0) : site);
  expect(tiedMoments(sites, model)).toBe(`${expected} by mistake when this project was saved. ${reload}`);
});

it.each(["Fe M1", "Fe orbit 2"])("keeps the full reference name %s", (label) => {
  const sites = [iron(label), atom("Ni1", 0), atom("Co1", 1.25)];
  expect(tiedMoments(sites, [iron(label), atom("Ni1", 0), atom("Co1", 0)])).toBe(`${warning.replace("C1 and O1", "Ni1 and Co1")} ${reload}`);
});

it("recognises a shared pair split into two magnetic orbits from P -1 to P 1", () => {
  const s = { ...structure, spaceGroup: buildSpaceGroup(2), sites: [atom("Ni1", 0.2), atom("Co1", 1.45)] };
  const model = { ...s, sites: [atom("Ni1", 0.2), atom("Co1", 0.2)] };
  const mag = buildMagneticModel(model, [0, 0, 0], ["Ni1", "Co1"], structure.spaceGroup.operations, { tieEqualMagnitude: "all" });
  expect(mag.params[0]!.label).toContain("=|M| Ni1+1 orbit 2");
  const refinement = { parameters: mag.params, bindings: mag.bindings };
  const workspace = { ...powder.workspace, magnetic: mag.magnetic, refinement };
  expect(open({ ...powder, structures: [s], workspace }).note).toBe(`${warning.replace("C1 and O1", "Ni1 and Co1")} ${reload}`);
});

const pdf = makeExamplePdfProject();
const pdfWs = pdf.workspace as PdfWorkspace;
const modes = buildSymmetryModes(structure);

it.each([false, true])("warns about the PDF local structure and keeps its fit (main structure affected = %s)", (both) => {
  const local = rows(pdfWs, together);
  const localStructure = { name: "CO", structure, parameters: local.params, bindings: local.bindings, window: { min: 1, max: 3 }, rw: 0.12 };
  const main = rows(pdfWs, both ? oneSite : alloys);
  const workspace = { ...pdfWs, localStructure, refinement: { parameters: main.params, bindings: main.bindings, lastResult } };
  const opened = open({ ...pdf, structures: [alloys], workspace });
  expect(opened.note).toContain("In the local structure, C1 and O1");
  expect(opened.note).toContain(both ? "Load both structures again" : "Load the local structure again");
  expect(opened.note?.includes("Mn2")).toBe(both);
  const page = untouched(opened.structures, opened.workspace) as PdfWorkspace;
  expect(page.localStructure).toEqual(localStructure);
  expect(page.refinement.lastResult).toEqual(both ? undefined : lastResult);
});

it("does not repeat the main structure's reminder at a step whose local structure alone is wrong", () => {
  const local = rows(pdfWs, together);
  const localStructure = { name: "CO", structure, parameters: local.params, bindings: local.bindings, window: { min: 1, max: 3 }, rw: 0.12 };
  const main = rows(pdfWs, structure);
  const marked = { ...structure, takenAsOneSite: [{ labels: ["C1", "O1"], kinds: ["bIso"] }] };
  const project = { structures: [marked], workspace: { ...pdfWs, localStructure, refinement: { parameters: main.params, bindings: main.bindings } } };
  const { note, reminder } = open({ ...pdf, ...project });
  expect(note).toBe(`In the local structure, ${warning} Load the local structure again and refit.`);
  expect(reminder).toBe(`In the main structure, ${later} In the local structure, ${warning} Load both structures again and refit.`);
  const history = recordStep(null, { ...project, kind: "open" });
  expect(openStep(history, history.current).note).toBe(note);
});

it("judges the PDF local structure at its saved positions, which the page does not snap", () => {
  const s = { ...structure, spaceGroup: buildSpaceGroup(2), sites: [atom("C1", -0.0004), atom("O1", 1.0008)] };
  const local = rows(pdfWs, together);
  const localStructure = { name: "CO", structure: s, parameters: local.params, bindings: local.bindings, window: { min: 1, max: 3 }, rw: 0.12 };
  const main = rows(pdfWs, alloys);
  const opened = open({ ...pdf, structures: [alloys], workspace: { ...pdfWs, localStructure, refinement: { parameters: main.params, bindings: main.bindings } } });
  expect((untouched(opened.structures, opened.workspace) as PdfWorkspace).localStructure!.structure.sites.map((a) => a.position[0])).toEqual([-0.0004, 1.0008]);
  expect(opened.note).toBe(`In the local structure, ${warning} Load the local structure again and refit.`);
});

it("tells the pairs apart, those found now from those of an earlier save", () => {
  const file = makeExampleSingleCrystalProject();
  const at = (fe: number): StructureModel => ({ ...structure, sites: [...structure.sites, atom("Fe1", 0.5), atom("Ni1", fe)], takenAsOneSite: [{ labels: ["C1", "O1"], kinds: ["bIso"] }] });
  const opening = (model: StructureModel) => {
    const spec = rows(file.workspace, model);
    return open({ ...file, structures: [at(1.75)], workspace: { ...file.workspace, refinement: { parameters: spec.params, bindings: spec.bindings, lastResult } } });
  };
  const iron = "Fe1 and Ni1 were treated as one site by mistake when this project was saved. Its last fit was cleared.";
  // A step says only what is wrong in it; the opening of the project adds the earlier save.
  const mixed = opening(at(0.5));
  expect([mixed.note, mixed.reminder]).toEqual([`${iron} ${reload}`, `${iron} ${later} ${reload}`]);
  // Both pairs in the file: two pairs, not a group of four; the mark of the first adds nothing.
  const both = opening({ ...at(0.5), sites: [atom("C1", 0), atom("O1", 0), atom("Fe1", 0.5), atom("Ni1", 0.5)] });
  expect(both.note).toBe(`C1 and O1, and Fe1 and Ni1 were grouped into shared sites by mistake when this project was saved. Its last fit was cleared. ${reload}`);
  const again = open(savedAgain({ ...file, structures: both.structures as StructureModel[], workspace: both.workspace }));
  expect([again.note, again.reminder]).toEqual([null, `C1 and O1, and Fe1 and Ni1 were grouped into shared sites by mistake in an earlier save of this project. ${reload}`]);
});

it("names six atoms of several pairs and counts the rest", () => {
  const names = ["C1", "O1", "Fe1", "Ni1", "Mn1", "Co1", "C2", "O2"];
  const pairs = [0, 2, 4, 6].map((i) => ({ labels: names.slice(i, i + 2), kinds: ["bIso"] }));
  const s = { ...structure, sites: names.map((n, i) => atom(n, i / 10)), takenAsOneSite: [...pairs, { labels: ["O1", "C1"], kinds: ["position"] }] };
  const text = (marks: readonly TakenAsOneSite[]) => open({ ...shared, structures: [{ ...s, takenAsOneSite: marks }], workspace: { ...powder.workspace, refinement: { parameters: [], bindings: [] } } }).reminder!.split(" were ")[0];
  expect(text(s.takenAsOneSite)).toBe("C1 and O1, Fe1 and Ni1, Mn1 and Co1, and 2 more");
  // Groups with an atom in common are one.
  expect(text([...pairs.slice(0, 2), { labels: ["O1", "Fe1"], kinds: ["occupancy"] }])).toBe("C1, O1, Fe1, and Ni1");
});

it("keeps the mark out of every export", () => {
  const marked = { ...structure, takenAsOneSite: [{ labels: ["C1", "O1"], kinds: ["bIso"] }] };
  const crystal = makeExampleSingleCrystalProject().workspace as SingleCrystalWorkspace;
  const { pattern } = powder.workspace as PowderWorkspace;
  const texts = (s: StructureModel): readonly string[] => [
    structureToCif(s),
    ...[
      ...(["fullprof", "gsas2"] as const).flatMap((target) => refinementBundle(target, s, pattern, { params, bindings, phases: [{ ...s, id: "second", name: "second" }] })),
      ...fullprofBundle(s, crystal.dataset),
      ...gsas2Bundle(s, crystal.dataset),
      ...pdfguiBundleOf(pdfPage(s, pdfWs.pattern)),
    ].map((e) => `${e.name}\n${typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data)}`),
  ];
  expect(texts(marked).length).toBeGreaterThan(15);
  expect(texts(marked)).toEqual(texts(structure));
  expect(texts(marked).join("")).not.toContain("takenAsOneSite");
});

it("keeps the mark out of the Copilot's state", async () => {
  const marked = { ...structure, takenAsOneSite: [{ labels: ["C1", "O1"], kinds: ["bIso"] }] };
  const { pattern } = powder.workspace as PowderWorkspace;
  const crystal = makeExampleSingleCrystalProject().workspace as SingleCrystalWorkspace;
  const states = (s: StructureModel) => Promise.all([
    sessionPort(loadedSession(s, pattern, DEFAULT_INSTRUMENT)).port,
    singleCrystalPort(s, crystal.dataset).port,
    pdfPort({ page: pdfPage(s, pdfWs.pattern) }).port,
  ].map(async (port) => (await executor(fakeHost(port).host).ex.run("get_state", {})).text));
  const texts = await states(marked);
  for (const text of texts) expect(text).toContain("O1");
  expect(texts).toEqual(await states(structure));
});

it("ignores a PDF symmetry mode that shifts both sites", () => {
  const refinement = { parameters: modes.parameters, bindings: modes.bindings, lastResult };
  const opened = open({ ...pdf, structures: [structure], workspace: { ...pdfWs, positionMode: "irreps", refinement } });
  expect(opened.note).toBeNull();
  expect(opened.workspace.refinement.lastResult).toEqual(lastResult);
});

it("clears errors after PDF mode conversion has already dropped the fit", () => {
  const spec = rows(pdfWs, together);
  const parameters = [...spec.params.filter((p) => p.id === "B_C1").map((p) => ({ ...p, esd: 0.1 })), modes.parameters[0]!];
  const bindings = [...spec.bindings.filter((b) => b.parameterId === "B_C1"), ...modes.bindings.filter((b) => b.parameterId === "mode_1")];
  const workspace = { ...pdfWs, positionMode: "irreps" as const, refinement: { parameters, bindings, lastResult } };
  const opened = open({ ...pdf, structures: [structure], workspace });
  expect(opened.note).toContain("Reopened on the corrected mode basis");
  expect(opened.note).toContain(`${warning} Its last fit was cleared. ${reload}`);
  expect(opened.workspace.refinement.lastResult).toBeUndefined();
  expect(opened.workspace.refinement.parameters.find((p) => p.id === "B_C1")!.esd).toBeUndefined();
});

it("clears PDF spin errors and the boxcar run, keeping the plan", () => {
  const mag = buildMagneticModel(structure, [0, 0, 0], ["C1"], structure.spaceGroup.operations);
  const spinModel = { magnetic: mag.magnetic, parameters: mag.params.map((p) => ({ ...p, esd: 0.2 })), bindings: mag.bindings };
  const step = { datasetId: "box", parameters: [], result: lastResult, carried: true };
  const lastRun = {
    windows: [{ center: 4, min: 1.5, max: 6.5 }], width: 5, restarts: 0, freeIds: ["B_C1"],
    series: [{ direction: "up" as const, result: { steps: [step], evolution: [] } }],
  };
  const { params, bindings } = rows(pdfWs, together);
  const workspace = { ...pdfWs, spinModel, boxcar: { ...pdfWs.boxcar!, lastRun }, refinement: { parameters: params, bindings, lastResult } };
  const opened = open({ ...pdf, structures: [structure], workspace }).workspace as PdfWorkspace;
  expect(opened.spinModel?.parameters.map((p) => [p.value, p.esd])).toEqual([[1, undefined], [0, undefined], [0, undefined]]);
  expect(opened.boxcar).toEqual(pdfWs.boxcar);
});

it.each([
  ["lastRun", { lastRun: { windows: [], width: 5, restarts: 0, freeIds: ["B_C1"], series: [] } }],
  ["joint", { joint: { localRows: "hold", range: { min: 1, max: 5 }, local: { source: "structure" }, basis: { average: {} }, exp: null, sphere: null } }],
] as const)("reports clearing boxcar.%s without a refinement result", (_, run) => {
  const spec = rows(pdfWs, together);
  const refinement = { parameters: spec.params, bindings: spec.bindings };
  const workspace = { ...pdfWs, boxcar: { ...pdfWs.boxcar!, ...run }, refinement };
  const opened = open({ ...pdf, structures: [structure], workspace });
  expect(opened.note).toBe(`${warning} Its last fit was cleared. ${reload}`);
  expect((opened.workspace as PdfWorkspace).boxcar).toEqual(pdfWs.boxcar);
});

it("recognises a shared U alone, with no fit to clear", () => {
  const file = makeExampleSingleCrystalProject();
  const aniso = (s: StructureModel): StructureModel => ({
    ...s, sites: s.sites.map((site) => ({ ...site, adp: { kind: "anisotropic", uAniso: [0.02, 0.02, 0.02, 0, 0, 0] } })),
  });
  const spec = rows(file.workspace, aniso(together));
  const refinement = { parameters: spec.params.filter((p) => p.kind === "uAniso"), bindings: spec.bindings.filter((b) => b.kind === "uAniso") };
  const workspace = { ...file.workspace, refinement };
  expect(open({ ...file, structures: [aniso(structure)], workspace }).note).toBe(`${warning} ${reload}`);
});

it("finds no mistake in two atoms that a special position joins, and keeps their fit", () => {
  const s = { ...structure, spaceGroup: buildSpaceGroup(2), sites: [atom("C1", -0.0004), atom("O1", 1.0008)] };
  for (const file of makeExampleProjects()) {
    const spec = rows(file.workspace, together);
    const workspace = { ...file.workspace, refinement: { parameters: spec.params, bindings: spec.bindings, lastResult } };
    const history = recordStep(null, { ...file, structures: [s], workspace, kind: "open" });
    for (const { note, snapshot } of [openStep(history, history.current), openSnapshot({ structures: [s], workspace })]) {
      expect(snapshot.structures[0]!.sites.map((a) => a.position[0])).toEqual([0, 1.0008]);
      expect(snapshot.structures[0]).not.toHaveProperty("takenAsOneSite");
      expect(note).toBeNull();
      expect(snapshot.workspace.refinement.lastResult).toEqual(lastResult);
    }
  }
});

it("does not blame a pair that only the snap moves apart", () => {
  const s = { ...structure, spaceGroup: buildSpaceGroup(2), sites: [atom("C1", 0.0004), atom("O1", 1.0013)] };
  const opened = open({ ...shared, structures: [s] });
  expect(opened.structures[0]!.sites.map((a) => a.position[0])).toEqual([0, 1.0013]);
  expect(opened.note).toBeNull();
});

it("shows the mark while two atoms of a group are there, and drops it when the structure is loaded again", () => {
  const file = makeExampleSingleCrystalProject();
  const spec = rows(file.workspace, together);
  const saved = savedAgain({ ...file, structures: [structure], workspace: { ...file.workspace, refinement: { parameters: spec.params, bindings: spec.bindings } } });
  const marked = saved.structures[0]!;
  const alone = { ...marked, sites: [marked.sites[0]!] };
  const { note, reminder, structures } = open({ ...saved, structures: [alone] });
  expect([note, reminder]).toEqual([null, undefined]);
  expect(structures[0]!.takenAsOneSite).toEqual(marked.takenAsOneSite);
  const page = singleCrystalPage(marked, (file.workspace as SingleCrystalWorkspace).dataset);
  expect(page.loaded.takenAsOneSite).toBeDefined();
  expect(withLoadedStructure(page, structure).loaded.takenAsOneSite).toBeUndefined();
});

it("still warns after the powder page has rebuilt its rows", () => {
  const opened = open(shared);
  const page = sessionFromPowderWorkspace(opened.workspace as PowderWorkspace, opened.structures, opened.keepPowderRows);
  const session = withBackgroundTerms(page.session, 3, page.instrument);
  const workspace = powderWorkspaceFrom(session, lastResult, page.instrument, page.instrumentLoaded, page.view);
  const again = open({ ...powder, structures: [session.structure], workspace });
  expect([again.note, again.reminder]).toEqual([null, `${later} ${reload}`]);
  expect(again.keepPowderRows).toBeUndefined();
  expect(again.workspace.refinement.lastResult).toEqual(lastResult);
});

it("shows a tied powder row at the value the curve uses", () => {
  const parameters = params.map((p) => p.id === "occ_C1" ? { ...p, value: 0.3 } : p.id === "occ_O1" ? { ...p, value: 0.9 } : p);
  const opened = open({ ...shared, workspace: { ...shared.workspace, refinement: { parameters, bindings, lastResult } } });
  const page = untouched(opened.structures, opened.workspace, opened.keepPowderRows);
  expect(page.refinement.parameters).toEqual(parameters.map((p) => p.id === "occ_O1" ? { ...p, value: 0.7 } : p));
  expect(page.refinement.lastResult).toEqual(lastResult);
});

it("judges each history step by its own rows and structure, read from a file", () => {
  const good = rows(powder.workspace, structure);
  const right = { structures: [structure], workspace: { ...powder.workspace, refinement: { parameters: good.params, bindings: good.bindings } } };
  let history = recordStep(null, { ...shared, kind: "open" });
  history = recordStep(history, { ...right, kind: "edit" });
  history = recordStep(history, { ...right, structures: [together], kind: "edit" });
  const file = parseProject(serializeProject({ ...powder, ...right, structures: [together], history }));
  const steps = file.history!.steps.map((step) => openStep(file.history!, step.id));
  expect(steps.map((step) => step.note)).toEqual([`${warning} ${reload}`, null, null]);
  expect(steps.map((step) => step.snapshot.structures[0]!.takenAsOneSite?.[0]!.labels)).toEqual([["C1", "O1"], undefined, undefined]);
});

describe("moments shared by mistake", () => {
  /** 0.0013 of its edge is 0.26 Å. */
  const longCell = { ...structure.cell, a: 200 };
  const sites = [atom("Fe1", 0), atom("Ni1", 1.25), atom("Co1", 0.5)];
  const s: StructureModel = { ...structure, sites };
  const old = (second: number): StructureModel => ({ ...s, sites: [sites[0]!, atom("Ni1", 0), atom("Co1", second)] });
  /** Moment rows as an older version made them, at values a fit could leave. */
  const moments = (model: StructureModel, k: number, options: Parameters<typeof buildMagneticModel>[4] = {}) => {
    const mag = buildMagneticModel(model, [k, 0, 0], sites.map((a) => a.label), s.spaceGroup.operations, options);
    return { ...mag, params: mag.params.map((p, i) => p.expression ? p : { ...p, value: 1.7 - 0.45 * i, fixed: i > 0 }) };
  };
  const cases = [
    ["one shared site", moments(old(0.5), 0), ["mom_Ni1_0", "mom_Ni1_1", "mom_Ni1_2"]],
    ["an equal size", moments(old(0.5), 0, { tieEqualMagnitude: "all" }), ["mom_Ni1_0", "mom_Ni1_1", "mom_Ni1_2"]],
    ["two arms", moments(old(0.5), 0.25), ["mom_Ni1_0", "mom_Ni1_0q", "mom_Ni1_1", "mom_Ni1_1q", "mom_Ni1_2", "mom_Ni1_2q"]],
    ["two arms of an equal size", moments(old(0.5), 0.25, { tieEqualMagnitude: "all" }), ["mom_Ni1_0", "mom_Ni1_0q", "mom_Ni1_1", "mom_Ni1_1q", "mom_Ni1_2", "mom_Ni1_2q"]],
  ] as const;
  const fit = { ...lastResult, agreement: { rFactor: 0.05 } };

  it.each(cases)("gives the single-crystal atoms their own rows: %s", (_, mag, ids) => {
    const file = makeExampleSingleCrystalProject();
    const example = file.workspace as SingleCrystalWorkspace;
    const satellites = [[1.25, 0, 0], [0.75, 1, 0], [0.25, 1, 2]].map(([h, k, l]) => ({ h: h!, k: k!, l: l!, iObs: 10, sigma: 1 }));
    const ws = { ...example, dataset: { ...example.dataset, reflections: [...example.dataset.reflections, ...satellites] } };
    // The atoms' own rows are right here: only the moment is shared.
    const spec = rows(ws, s);
    const refinement = { parameters: [...spec.params, ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
    const saved = { ...file, structures: [s], workspace: { ...ws, magnetic: mag.magnetic, refinement } };
    const opened = open(saved);
    expect(opened.note).toBe(`Fe1 and Ni1 were treated as one site by mistake when this project was saved. Its last fit was cleared. ${reload}`);
    expect(opened.structures[0]!.takenAsOneSite).toEqual([{ labels: ["Fe1", "Ni1"], kinds: ["moment"] }]);
    const page = opened.workspace.refinement;
    const added = page.parameters.filter((p) => !refinement.parameters.some((q) => q.id === p.id));
    expect(added.map((p) => p.id)).toEqual(ids);
    for (const p of added) {
      expect(p).toMatchObject({ ...mag.params.find((q) => q.id === p.id.replace("Ni1", "Fe1"))!, id: p.id, label: expect.stringMatching(/^Ni1 M \d( cos| sin)? \(M[xyz]\)$/) });
      expect(page.bindings.filter((b) => b.parameterId === p.id).map((b) => b.targetKey)).toEqual(["Ni1"]);
    }
    expect(page.parameters.filter((p) => p.label.includes("+1"))).toEqual([]);
    const intensities = (restore: SingleCrystalWorkspace) => singleCrystalView(singleCrystalPage(s, ws.dataset, { restore })).obsCalc.map((o) => o.iCalc);
    expect(intensities(opened.workspace as SingleCrystalWorkspace)).toEqual(intensities(saved.workspace));
    expect(intensities({ ...saved.workspace, refinement: { parameters: spec.params, bindings: spec.bindings } })).not.toEqual(intensities(saved.workspace));

    const again = open(savedAgain(saved, fit));
    expect([again.note, again.reminder]).toEqual([null, `Fe1 and Ni1 were treated as one site by mistake in an earlier save of this project. ${reload}`]);
    expect(again.workspace.refinement.lastResult).toEqual(fit);
    expect(again.workspace.refinement.parameters).toEqual(untouched(opened.structures, opened.workspace).refinement.parameters);
  });

  it.each(cases)("gives the atoms of a PDF spin model their own rows: %s", (_, mag, ids) => {
    const file = makeExamplePdfProject();
    const ws = { ...file.workspace as PdfWorkspace, pattern: { ...(file.workspace as PdfWorkspace).pattern, scatteringType: "neutron" as const } };
    const spec = rows(ws, s);
    // The page's rows hold the refined values, the spin model those it was handed over with.
    const spinModel = { magnetic: mag.magnetic, parameters: mag.params, bindings: mag.bindings };
    const refined = mag.params.map((p) => p.expression ? p : { ...p, value: p.value + 0.31 });
    const refinement = { parameters: [...spec.params, ...refined], bindings: [...spec.bindings, ...mag.bindings], lastResult };
    const saved = { ...file, structures: [s], workspace: { ...ws, spinModel, refinement } };
    const opened = open(saved);
    expect(opened.structures[0]!.takenAsOneSite).toEqual([{ labels: ["Fe1", "Ni1"], kinds: ["spin"] }]);
    const next = opened.workspace as PdfWorkspace;
    for (const { parameters, bindings } of [next.refinement, next.spinModel!]) {
      expect(parameters.filter((p) => p.id.startsWith("mom_Ni1")).map((p) => p.id)).toEqual(ids);
      for (const id of ids) {
        expect(parameters.find((p) => p.id === id)!.value).toBe(parameters.find((p) => p.id === id.replace("Ni1", "Fe1"))!.value);
        expect(bindings.filter((b) => b.parameterId === id).map((b) => b.targetKey)).toEqual(["Ni1"]);
      }
    }
    const curve = (restore: PdfWorkspace) => pdfView(pdfPage(s, ws.pattern, { restore })).curves.yCalc;
    expect(curve(next)).toEqual(curve(saved.workspace));
    expect(curve({ ...ws, refinement: { parameters: spec.params, bindings: spec.bindings } })).not.toEqual(curve(saved.workspace));

    const again = open(savedAgain(saved, fit));
    expect([again.note, again.reminder]).toEqual([null, `Fe1 and Ni1 were treated as one site by mistake in an earlier save of this project. ${reload}`]);
    expect(again.workspace.refinement.lastResult).toEqual(fit);
  });

  /** A single-crystal project with these moments on `model`, opened. */
  const openedWith = (model: StructureModel, mag: { magnetic: SingleCrystalWorkspace["magnetic"]; params: RefinementParameter[]; bindings: ParameterBinding[] }) => {
    const file = makeExampleSingleCrystalProject();
    const refinement = { parameters: mag.params, bindings: mag.bindings, lastResult };
    const saved = { ...file, structures: [model], workspace: { ...file.workspace, magnetic: mag.magnetic!, refinement } as SingleCrystalWorkspace };
    return { saved, ...open(saved), again: open(savedAgain(saved, fit)) };
  };
  const labels = (ws: Workspace) => Object.fromEntries(ws.refinement.parameters.filter((p) => p.kind === "momentMode").map((p) => [p.id, p.label]));

  it("names the rows of a group tied to another atom's size, or leading one", () => {
    const four = { ...s, sites: [atom("Co1", 0.5), atom("Fe1", 0), atom("Ni1", 1), atom("Mn1", 1.25)] };
    const model = { ...four, sites: four.sites.map((a) => a.label === "Co1" ? a : atom(a.label, 0)) };
    const build = (order: string[]) => buildMagneticModel(model, [0, 0, 0], order, s.spaceGroup.operations, { tieEqualMagnitude: "all" });
    const tied = openedWith(four, build(["Co1", "Fe1", "Ni1", "Mn1"]));
    expect(labels(tied.workspace)).toMatchObject({ mom_Co1_0: "Co1 M 1 (Mx) =|M| Fe1+1", mom_Mn1_0: "Mn1 M 1 (Mx)" });
    const leading = openedWith(four, build(["Fe1", "Ni1", "Mn1", "Co1"]));
    expect(labels(leading.workspace)).toMatchObject({ mom_Fe1_0: "Fe1+1 M 1 (Mx) =|M| Co1", mom_Mn1_0: "Mn1 M 1 (Mx)" });
    for (const { again } of [tied, leading]) expect(again.workspace.refinement.lastResult).toEqual(fit);
  });

  it("takes the value of a size that follows another atom's from its tie, not from the row", () => {
    // A mirror through the first pair leaves one direction there and two at Co1.
    const operations = [...s.spaceGroup.operations, { rotation: [[1, 0, 0], [0, 1, 0], [0, 0, -1]], translation: [0, 0, 0], xyz: "x,y,-z" }] as const;
    const at = (label: string, x: number, z: number): AtomSite => ({ ...atom(label, x), position: [x, 0, z] });
    const four = { ...s, spaceGroup: { operations }, sites: [at("Co1", 0.5, 0.3), at("Fe1", 0, 0), at("Ni1", 1.25, 0)] } as StructureModel;
    const model = { ...four, sites: [four.sites[0]!, four.sites[1]!, at("Ni1", 0, 0)] };
    const mag = buildMagneticModel(model, [0, 0, 0], ["Co1", "Fe1", "Ni1"], operations, { tieEqualMagnitude: "all" });
    const follower = mag.params.find((p) => p.id === "mom_Fe1_0")!;
    expect(follower.expression).toContain("hypot(");
    const params = mag.params.map((p) => (p.id === "mom_Co1_0" ? { ...p, value: 3, initialValue: 1.5 } : p.id === "mom_Co1_1" ? { ...p, value: 4, initialValue: 2 } : p));
    const { workspace, saved, again } = openedWith(four, { ...mag, params });
    const own = workspace.refinement.parameters.find((p) => p.id === "mom_Ni1_0")!;
    expect(own).toMatchObject({ value: 5, initialValue: 2.5, label: "Ni1 M (Mz)" });
    expect(own.expression).toBeUndefined();
    expect(labels(workspace)).toMatchObject({ mom_Fe1_0: "Fe1 M (Mz) = |M(Co1)|", mom_Co1_0: "Co1 M 1 (Mx) =|M| Fe1", mom_Co1_1: "Co1 M 2 (My) =|M| Fe1" });
    const page = (restore: SingleCrystalWorkspace) => singleCrystalPage(four, restore.dataset, { restore });
    const intensities = (m: ReturnType<typeof page>) => singleCrystalView(m).obsCalc.map((o) => o.iCalc);
    const [before, after] = [page(saved.workspace), page(workspace as SingleCrystalWorkspace)];
    expect(intensities(after)).toEqual(intensities(before));
    // Reset gives the moment the tied row went back to.
    expect(intensities(withReset(after))).toEqual(intensities(withReset(before)));
    expect(intensities(withReset(after))).not.toEqual(intensities(after));
    expect(again.workspace.refinement.lastResult).toEqual(fit);
  });

  it("keeps the orbits of a separated atom apart", () => {
    const parent = { ...s, spaceGroup: buildSpaceGroup(2), sites: [atom("Ni1", 0.2), atom("Co1", 1.45)] };
    const model = { ...parent, sites: [atom("Ni1", 0.2), atom("Co1", 0.2)] };
    for (const tieEqualMagnitude of [false, "all"] as const) {
      const mag = buildMagneticModel(model, [0, 0, 0], ["Ni1", "Co1"], structure.spaceGroup.operations, { tieEqualMagnitude });
      const { workspace, again } = openedWith(parent, mag);
      const own = Object.entries(labels(workspace)).filter(([id]) => id.startsWith("mom_Co1"));
      expect(own.slice(0, 4).map(([id, label]) => `${id}: ${label}`)).toEqual([
        ...["mom_Co1_0: Co1 M 1 (Mx)", "mom_Co1_1: Co1 M 2 (My)", "mom_Co1_2: Co1 M 3 (Mz)"].map((l) => (tieEqualMagnitude ? `${l} =|M| Co1 orbit 2` : l)),
        ...(tieEqualMagnitude ? [] : ["mom_Co1_o2_0: Co1 orbit 2 M 1 (Mx)"]),
      ]);
      expect(again.workspace.refinement.lastResult).toEqual(fit);
    }
    const arms = labels(openedWith(parent, buildMagneticModel(model, [0.25, 0, 0], ["Ni1", "Co1"], structure.spaceGroup.operations, { tieEqualMagnitude: "all" })).workspace);
    expect(arms).toMatchObject({ mom_Co1_0: "Co1 M 1 cos (Mx) =|M| Co1 orbit 2", mom_Co1_0q: "Co1 M 1 sin (Mx)" });
  });

  it("renames the group Fe1+1, not an atom of that name", () => {
    const literal = (x: number) => ({ ...atom("Fe1", x), label: "Fe1+1" });
    const three = { ...s, sites: [atom("Fe1", 0.1), atom("Ni1", 1.35), literal(0.7), atom("Co1", 0.5)] };
    const model = { ...three, sites: three.sites.map((a) => (a.label === "Ni1" ? atom("Ni1", 0.1) : a)) };
    const label = (order: string[]) => {
      const { workspace } = openedWith(three, buildMagneticModel(model, [0, 0, 0], order, s.spaceGroup.operations, { tieEqualMagnitude: "all" }));
      expect(workspace.refinement.bindings.some((b) => b.parameterId === "mom_Ni1_0")).toBe(true);
      return workspace.refinement.parameters.find((p) => / M 1 .*=/.test(p.label))!.label;
    };
    expect(label(["Fe1", "Ni1", "Fe1+1"])).toBe("Fe1 M 1 (Mx) =|M| Fe1+1");
    expect(label(["Fe1+1", "Fe1", "Ni1"])).toBe("Fe1+1 M 1 (Mx) =|M| Fe1");
    expect(label(["Co1", "Fe1", "Ni1", "Fe1+1"])).toBe("Co1 M 1 (Mx) =|M| Fe1, Fe1+1");
    expect(label(["Co1", "Fe1+1", "Fe1", "Ni1"])).toBe("Co1 M 1 (Mx) =|M| Fe1+1, Fe1");
  });

  it("renames the group Fe1+1 where a size follows it, or follows an atom of that name", () => {
    // The mirror leaves one direction at z = 0 and two at z = 0.3, whose size the others follow.
    const operations = [...s.spaceGroup.operations, { rotation: [[1, 0, 0], [0, 1, 0], [0, 0, -1]], translation: [0, 0, 0], xyz: "x,y,-z" }] as const;
    const at = (label: string, x: number, z: number): AtomSite => ({ ...atom("Fe1", x), label, position: [x, 0, z] });
    const names = (group: number, literal: number) => {
      const three = { ...s, spaceGroup: { operations }, sites: [at("Fe1", 0, group), at("Ni1", 1.25, group), at("Fe1+1", 0.7, literal)] } as StructureModel;
      const model = { ...three, sites: [three.sites[0]!, at("Ni1", 0, group), three.sites[2]!] };
      return labels(openedWith(three, buildMagneticModel(model, [0, 0, 0], ["Fe1", "Ni1", "Fe1+1"], operations, { tieEqualMagnitude: "all" })).workspace);
    };
    expect(names(0.3, 0)).toMatchObject({ mom_Fe1_0: "Fe1 M 1 (Mx) =|M| Fe1+1", "mom_Fe1+1_0": "Fe1+1 M (Mz) = |M(Fe1)|" });
    expect(names(0, 0.3)).toMatchObject({ mom_Fe1_0: "Fe1 M (Mz) = |M(Fe1+1)|", "mom_Fe1+1_0": "Fe1+1 M 1 (Mx) =|M| Fe1" });
  });

  describe("judged at the positions the model was built from", () => {
    const at = (label: string, x: number, y: number): AtomSite => ({ ...atom(label, x), occupancy: 0.5, position: [x, y, 0.2] });
    const neutron = { ...pdfWs, pattern: { ...pdfWs.pattern, scatteringType: "neutron" as const } };
    /** A project whose moments were built by an older version, in which each gap over one cell counted as none. */
    const project = (technique: "pdf" | "powder", loaded: AtomSite[], shifts: Record<string, number>, extra: Partial<PdfWorkspace> = {}): ProjectFile => {
      const model = { ...structure, sites: loaded };
      const ws = technique === "pdf" ? neutron : powder.workspace;
      const spec = rows(ws, model);
      const own = spec.params.map((p) => (p.id in shifts ? { ...p, value: shifts[p.id]! } : p));
      expect(Object.keys(shifts).every((id) => own.some((p) => p.id === id))).toBe(true);
      const one = { ...model, sites: [loaded[0]!, { ...loaded[1]!, position: loaded[0]!.position }] };
      const mag = buildMagneticModel(one, [0, 0, 0], ["Fe1", "Ni1"], model.spaceGroup.operations);
      expect(mag.params).toHaveLength(3);
      const refinement = { parameters: [...own, ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
      const workspace = technique === "pdf"
        ? { ...neutron, spinModel: { magnetic: mag.magnetic, parameters: mag.params, bindings: mag.bindings }, refinement, ...extra }
        : { ...ws, magnetic: mag.magnetic, refinement };
      return { ...(technique === "pdf" ? pdf : powder), structures: [model], workspace: workspace as Workspace };
    };
    const ties = (ws: Workspace) => [...new Set(ws.refinement.bindings.filter((b) => b.kind === "momentMode").map((b) => b.parameterId))];
    const right = [at("Fe1", 0.1, 0.12), at("Ni1", 1.11, 0.12)];

    it.each(["pdf", "powder"] as const)("keeps a right tie of atoms that the refined shifts bring together: %s", (technique) => {
      const file = project(technique, right, { pos_Ni1_0: -0.01 });
      const opened = open(file);
      expect([opened.note, opened.reminder, opened.structures[0]!.takenAsOneSite]).toEqual([null, undefined, undefined]);
      expect(ties(opened.workspace)).toEqual(["mom_Fe1_0", "mom_Fe1_1", "mom_Fe1_2"]);
      expect(opened.workspace.refinement.lastResult).toEqual(lastResult);
      if (technique === "powder") return;
      // The shared row still drives both atoms.
      const curve = (ws: Workspace) => {
        const refinement = { ...ws.refinement, parameters: ws.refinement.parameters.map((p) => (p.id === "mom_Fe1_0" ? { ...p, value: 3 } : p)) };
        return pdfView(pdfPage(file.structures[0]!, neutron.pattern, { restore: { ...ws, refinement } as PdfWorkspace })).curves.yCalc;
      };
      expect(curve(opened.workspace)).toEqual(curve(file.workspace));
    });

    it("keeps a right tie of atoms that refined apart after it was made", () => {
      const file = project("pdf", [at("Fe1", 0.1, 0.12), at("Ni1", 1.1, 0.12)], { pos_Fe1_0: -0.15 });
      const refinement = { ...file.workspace.refinement, bindings: file.workspace.refinement.bindings.filter((b) => b.kind !== "positionShift" || b.targetKey === "Fe1") };
      const opened = open({ ...file, workspace: { ...file.workspace, refinement } as Workspace });
      expect(opened.note).toBeNull();
      expect(ties(opened.workspace)).toEqual(["mom_Fe1_0", "mom_Fe1_1", "mom_Fe1_2"]);
    });

    it("keeps a right tie at the positions of a mode set's own structure", () => {
      const parent = { ...structure, sites: [right[0]!, at("Ni1", 1.1, 0.12)] };
      const set = buildSymmetryModes(parent);
      const file = project("pdf", right, {}, { positionMode: "irreps", distortionModes: { set, parentName: "parent" } });
      const { parameters, bindings } = file.workspace.refinement;
      const refinement = { parameters: [...parameters.filter((p) => p.kind !== "positionShift"), ...set.parameters], bindings: [...bindings.filter((b) => b.kind !== "positionShift"), ...set.bindings] };
      const opened = open({ ...file, workspace: { ...file.workspace, refinement } as Workspace });
      expect(opened.note).toBeNull();
      expect(ties(opened.workspace)).toEqual(["mom_Fe1_0", "mom_Fe1_1", "mom_Fe1_2"]);
    });

    it.each(["pdf", "powder"] as const)("finds a wrong tie that only the refined shifts made: %s", (technique) => {
      const file = project(technique, [at("Fe1", 0.1, 0.12), at("Ni1", 1.35, 0.13)], { pos_Ni1_1: -0.01 });
      const opened = open(file);
      expect(opened.note).toContain("Fe1 and Ni1 were treated as one site by mistake when this project was saved.");
      expect(opened.structures[0]!.takenAsOneSite).toEqual([{ labels: ["Fe1", "Ni1"], kinds: [technique === "pdf" ? "spin" : "moment"] }]);
      const three = ["mom_Fe1_0", "mom_Fe1_1", "mom_Fe1_2"];
      expect(ties(opened.workspace)).toEqual(technique === "pdf" ? ["mom_Fe1_0", "mom_Ni1_0", "mom_Fe1_1", "mom_Ni1_1", "mom_Fe1_2", "mom_Ni1_2"] : three);
    });

    it("reads the shifts of the phase with the moments, not those of another phase with the same labels", () => {
      const first = { ...structure, sites: right };
      const second = { ...structure, id: "second", name: "Second", sites: [right[0]!, at("Ni1", 1.6, 0.4)] };
      const spec = rows(powder.workspace, first, [second]);
      const mag = buildMagneticModel({ ...first, sites: [right[0]!, at("Ni1", 0.1, 0.12)] }, [0, 0, 0], ["Fe1", "Ni1"], structure.spaceGroup.operations);
      const shift = (id: string) => spec.bindings.find((b) => b.kind === "positionShift" && b.targetId === id && b.targetKey === "Ni1" && b.axis?.[0] === 1)!.parameterId;
      const parameters = spec.params.map((p) => (p.id === shift(first.id) ? { ...p, value: -0.01 } : p.id === shift(second.id) ? { ...p, value: 0.2 } : p));
      const workspace = { ...powder.workspace, magnetic: mag.magnetic, refinement: { parameters: [...parameters, ...mag.params], bindings: [...spec.bindings, ...mag.bindings] } } as Workspace;
      expect(open({ ...powder, structures: [first, second], workspace }).note).toBeNull();
    });

    it("splits without a word a right tie of the refined positions that the snap parts by over 0.2 Å", () => {
      const model: StructureModel = { ...structure, cell: longCell, spaceGroup: buildSpaceGroup(2), sites: [atom("Fe1", 0.0004), atom("Ni1", 1.35)] };
      const spec = rows(neutron, model);
      const row = spec.bindings.find((b) => b.kind === "positionShift" && b.targetKey === "Ni1" && b.axis?.[0] === 1)!.parameterId;
      const mag = buildMagneticModel({ ...model, sites: [atom("Fe1", 0), atom("Ni1", 0)] }, [0, 0, 0], ["Fe1", "Ni1"], model.spaceGroup.operations);
      const refinement = { parameters: [...spec.params.map((p) => (p.id === row ? { ...p, value: 1.0013 - 1.35 } : p)), ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
      const opened = open({ ...pdf, structures: [model], workspace: { ...neutron, spinModel: { magnetic: mag.magnetic, parameters: mag.params, bindings: mag.bindings }, refinement } });
      expect([opened.note, opened.workspace.refinement.lastResult]).toEqual([null, lastResult]);
      expect(ties(opened.workspace)).toContain("mom_Ni1_0");
    });

    it("judges a nuclear tie at the loaded positions alone", () => {
      const model = { ...structure, sites: [at("Fe1", 0.1, 0.12), at("Ni1", 1.35, 0.12)] };
      const file = project("powder", model.sites, { pos_Ni1_0: -0.25 });
      const shared = rows(powder.workspace, { ...model, sites: [model.sites[0]!, at("Ni1", 0.1, 0.12)] }).bindings.filter((b) => b.kind === "bIso");
      const refinement = { ...file.workspace.refinement, bindings: [...file.workspace.refinement.bindings.filter((b) => b.kind !== "bIso"), ...shared] };
      expect(open({ ...file, workspace: { ...file.workspace, refinement } as Workspace }).structures[0]!.takenAsOneSite).toEqual([{ labels: ["Fe1", "Ni1"], kinds: ["bIso"] }]);
    });
  });

  it("keeps the row of the atoms that stay together when the snap parts a third from them by over 0.2 Å", () => {
    const three: StructureModel = { ...structure, cell: longCell, spaceGroup: buildSpaceGroup(2), sites: [atom("Fe1", 0.0004), atom("Co1", 1.0002), atom("Ni1", 1.0013)] };
    const one = { ...three, sites: three.sites.map((a) => atom(a.label, 0)) };
    const { note, workspace, again } = openedWith(three, buildMagneticModel(one, [0, 0, 0], ["Fe1", "Co1", "Ni1"], three.spaceGroup.operations));
    expect(note).toBeNull();
    expect(labels(workspace)).toMatchObject({ mom_Fe1_0: "Fe1+1 M 1 (Mx)", mom_Ni1_0: "Ni1 M 1 (Mx)" });
    expect([again.note, again.workspace.refinement.lastResult]).toEqual([null, fit]);
  });

  it.each(["singleCrystal", "pdf"] as const)("gives a pair that the snap parts by over 0.2 Å rows of its own, silently, and keeps every later fit: %s", (technique) => {
    const model: StructureModel = { ...structure, cell: longCell, spaceGroup: buildSpaceGroup(2), sites: [atom("Fe1", 0.0004), atom("Ni1", 1.0013)] };
    const one = { ...model, sites: [atom("Fe1", 0), atom("Ni1", 0)] };
    const example = makeExampleProjects().find((f) => f.workspace.technique === technique)!;
    const ws = technique === "pdf" ? { ...example.workspace, pattern: { ...pdfWs.pattern, scatteringType: "neutron" } } as PdfWorkspace : example.workspace;
    const spec = rows(ws, one);
    const mag = buildMagneticModel(one, [0, 0, 0], ["Fe1", "Ni1"], model.spaceGroup.operations);
    const refinement = { parameters: [...spec.params, ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
    const spin = { magnetic: mag.magnetic, parameters: mag.params, bindings: mag.bindings };
    const saved = { ...example, structures: [model], workspace: { ...ws, refinement, ...(technique === "pdf" ? { spinModel: spin } : { magnetic: mag.magnetic }) } as Workspace };
    const opened = open(saved);
    expect(opened.structures[0]!.sites.map((a) => a.position[0])).toEqual([0, 1.0013]);
    expect([opened.note, opened.reminder, opened.structures[0]!.takenAsOneSite]).toEqual([null, undefined, undefined]);
    expect(opened.workspace.refinement.lastResult).toEqual(lastResult);
    const drives = (w: Workspace) => mag.params.map((p) => {
      const own = p.id.replace("Fe1", "Ni1");
      return [w.refinement.bindings.find((b) => b.parameterId === own)?.targetKey, w.refinement.parameters.find((q) => q.id === own)?.value];
    });
    expect(drives(opened.workspace)).toEqual(mag.params.map((p) => ["Ni1", p.value]));
    // Nothing calculated changes: the same rows with the moment still shared give the same numbers.
    const { parameters, bindings } = opened.workspace.refinement;
    const shared = { ...opened.workspace, refinement: { parameters, bindings: bindings.map((b) => ({ ...b, parameterId: b.parameterId.replace("mom_Ni1", "mom_Fe1") })) } } as Workspace;
    const calculated = (restore: Workspace) => restore.technique === "singleCrystal"
      ? singleCrystalView(singleCrystalPage(opened.structures[0]!, restore.dataset, { restore })).obsCalc.map((o) => o.iCalc)
      : pdfView(pdfPage(opened.structures[0]!, (restore as PdfWorkspace).pattern, { restore: restore as PdfWorkspace })).curves.yCalc;
    expect(calculated(opened.workspace)).toEqual(calculated(shared));
    let next = savedAgain(saved, fit);
    for (let opening = 0; opening < 3; opening++) {
      const again = open(next);
      expect([again.note, again.reminder, again.structures[0]!.takenAsOneSite]).toEqual([null, undefined, undefined]);
      expect(again.workspace.refinement.lastResult).toEqual(fit);
      expect(drives(again.workspace)).toEqual(drives(opened.workspace));
      next = savedAgain(next);
    }
  });
});

describe("atoms that share one moment within 0.2 Å", () => {
  const at = (label: string, x: number, y = 0.12): AtomSite => ({ ...atom(label, x), occupancy: 0.5, position: [x, y, 0.2] });
  const techniques = ["pdf", "powder", "singleCrystal"] as const;
  type Technique = (typeof techniques)[number];
  interface Case {
    readonly cell?: Partial<StructureModel["cell"]>;
    /** The atoms' own B and position rows were shared as well. */
    readonly allShared?: boolean;
    readonly extra?: Partial<SingleCrystalWorkspace>;
  }
  /** A project whose moment rows drive all atoms of `loaded` as one site, at the shifts a later fit gave. */
  const project = (technique: Technique, loaded: AtomSite[], shifts: Record<string, number>, { cell, allShared, extra }: Case = {}): ProjectFile => {
    const file = makeExampleProjects().find((f) => f.workspace.technique === technique)!;
    const ws = (technique === "pdf" ? { ...file.workspace, pattern: { ...pdfWs.pattern, scatteringType: "neutron" } } : file.workspace) as Workspace;
    const model = { ...structure, cell: { ...structure.cell, ...cell }, sites: loaded };
    const one = { ...model, sites: loaded.map((a) => ({ ...a, position: loaded[0]!.position })) };
    const spec = rows(ws, allShared ? one : model);
    expect(Object.keys(shifts).filter((id) => !spec.params.some((p) => p.id === id))).toEqual([]);
    const own = spec.params.map((p) => (p.id in shifts ? { ...p, value: shifts[p.id]! } : p));
    const mag = buildMagneticModel(one, [0, 0, 0], loaded.map((a) => a.label), model.spaceGroup.operations);
    const refinement = { parameters: [...own, ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
    const magnetic = technique === "pdf" ? { spinModel: { magnetic: mag.magnetic, parameters: mag.params, bindings: mag.bindings } } : { magnetic: mag.magnetic };
    return { ...file, structures: [model], workspace: { ...ws, refinement, ...magnetic, ...extra } as Workspace };
  };
  /** What the page says and shows: the moment rows named "Mx", and whether the fit stays. */
  const shown = (file: ProjectFile) => {
    const { note, reminder, structures, workspace } = open(file);
    const names = workspace.refinement.parameters.filter((p) => p.kind === "momentMode" && p.label.endsWith("(Mx)")).map((p) => p.label.split(" M ")[0]);
    return { note, reminder, marks: structures[0]!.takenAsOneSite?.[0]!.kinds, names, fit: workspace.refinement.lastResult !== undefined };
  };
  const joined = (name = "Fe1+1") => ({ note: null, reminder: undefined, marks: undefined, names: [name], fit: true });
  /** As before this rule: powder keeps its rows and fit under the warning, the other pages separate the atoms and clear the fit. */
  const parted = (technique: Technique, names: readonly string[] = ["Fe1", "Ni1"]) => ({
    note: expect.stringContaining("by mistake when this project was saved."),
    marks: [technique === "pdf" ? "spin" : "moment"],
    names: technique === "powder" ? [`Fe1+${names.length - 1}`] : names,
    fit: technique === "powder",
  });
  // The moment was joined with Ni1 at 1.1, beside Fe1 at 0.1; a later fit left it `gap` Å away.
  const refinedApart = (gap: number) => ({ pos_Ni1_0: 1.1 + gap / 6 - 1.11 });

  describe.each(techniques)("%s", (technique) => {
    it.each([0.007, 0.19, 0.2])("stay joined, without a word, and keep the fit at %s Å", (gap) => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.11)], refinedApart(gap));
      expect(shown(file)).toEqual(joined());
      expect(shown(savedAgain(file))).toEqual(joined());
    });

    it("are judged as before at 0.21 Å", () => {
      expect(shown(project(technique, [at("Fe1", 0.1), at("Ni1", 1.11)], refinedApart(0.21)))).toMatchObject(parted(technique));
    });

    it("are measured in the crystal's own cell, oblique", () => {
      // 0.24 Å along each of two axes 150° apart: 0.12 Å; 0.15 Å along one and back along the other: 0.29 Å.
      const cell = { gamma: 150 };
      expect(shown(project(technique, [at("Fe1", 0.1), at("Ni1", 1.14, 1.16)], {}, { cell }))).toEqual(joined());
      expect(shown(project(technique, [at("Fe1", 0.1), at("Ni1", 1.125, -0.905)], {}, { cell }))).toMatchObject(parted(technique));
    });

    it.each([[0.999, 0.001], [0.999, 2.001], [0.001, -1.001]])("are measured across the cell edge: %s and %s", (fe, ni) => {
      expect(shown(project(technique, [at("Fe1", fe), at("Ni1", ni)], {}))).toEqual(joined());
    });

    it("are a group of three where those that are that close stay joined", () => {
      const three = (ni: number, co: number) => shown(project(technique, [at("Fe1", 0.1), at("Ni1", 1.1 + ni / 6), at("Co1", -0.9 + co / 6)], {}));
      expect(three(0.15, 0.05)).toEqual(joined("Fe1+2"));
      const named = (names: readonly string[]) => ({ ...parted(technique, names), ...(technique === "powder" ? { names: ["Fe1+2"] } : {}), note: expect.stringContaining("Fe1, Ni1, and Co1 were grouped into shared sites by mistake when this project was saved.") });
      // Ni1 and Co1 are 0.3 Å apart, each 0.15 Å from Fe1: the first of them stays with it.
      expect(three(0.15, -0.15)).toMatchObject(named(["Fe1+1", "Co1"]));
      expect(three(0.5, 0.1)).toMatchObject(named(["Fe1+1", "Ni1"]));
      expect(three(0.5, 0.6)).toMatchObject(named(["Fe1", "Ni1+1"]));
      expect(three(0.5, 1)).toMatchObject(named(["Fe1", "Ni1", "Co1"]));
    });

    it("are left as they are at the next opening, and a new fit stays, when a third was separated", () => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.1 + 0.5 / 6), at("Co1", -0.9 + 0.1 / 6)], {});
      const next = shown(savedAgain(file, lastResult));
      expect(next).toMatchObject({ names: technique === "powder" ? ["Fe1+2"] : ["Fe1+1", "Ni1"], fit: true });
      expect(next.note === null).toBe(technique !== "powder");
      expect(next.reminder === undefined).toBe(technique === "powder");
    });

    it("keep the moment while a B shared by mistake is named and separated", () => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.11)], {}, { allShared: true });
      const powder = technique === "powder";
      const opened = open(file);
      expect(opened.note).toContain("Fe1 and Ni1 were treated as one site by mistake when this project was saved.");
      expect(opened.structures[0]!.takenAsOneSite![0]!.kinds).toContain("bIso");
      expect(opened.structures[0]!.takenAsOneSite![0]!.kinds).not.toContain(technique === "pdf" ? "spin" : "moment");
      const page = untouched(opened.structures, opened.workspace, opened.keepPowderRows).refinement;
      expect(page.bindings.filter((b) => b.kind === "bIso").map((b) => b.parameterId)).toEqual(powder ? ["B_Fe1", "B_Fe1"] : ["B_Fe1", "B_Ni1"]);
      expect(shown(file)).toMatchObject({ names: ["Fe1+1"], fit: powder });
      // A new fit then stays, with the moment still shared.
      expect(shown(savedAgain(file, lastResult))).toMatchObject({ note: powder ? expect.any(String) : null, names: ["Fe1+1"], fit: true });
    });

    it("keep B and the moment both when they were one site as loaded, however far apart they refined", () => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.1)], { pos_Fe1_0: 0.1 }, { allShared: true });
      const { parameters, bindings } = file.workspace.refinement;
      const refinement = { parameters, bindings: bindings.filter((b) => b.kind !== "positionShift" || b.targetKey === "Fe1"), lastResult };
      const saved = { ...file, workspace: { ...file.workspace, refinement } as Workspace };
      expect(shown(saved)).toEqual(joined());
      expect(open(saved).workspace.refinement.bindings.filter((b) => b.kind === "bIso").map((b) => b.parameterId)).toEqual(["B_Fe1", "B_Fe1"]);
    });

    it("are judged where the page puts them when their shift was shared by mistake too", () => {
      // The powder page still moves both by the shared shift; on the others it is Fe1's alone.
      const keepsShift = technique === "powder";
      const near = project(technique, [at("Fe1", 0.1), at("Ni1", 1.14)], { pos_Fe1_0: 0.01 }, { allShared: true });
      const far = project(technique, [at("Fe1", 0.1), at("Ni1", 1.13)], { pos_Fe1_0: -0.01 }, { allShared: true });
      expect(shown(near).names).toEqual(["Fe1+1"]);
      expect(shown(near).marks!.includes(technique === "pdf" ? "spin" : "moment")).toBe(keepsShift);
      expect(shown(far).names).toEqual(keepsShift ? ["Fe1+1"] : ["Fe1", "Ni1"]);
      for (const file of [near, far]) {
        const next = shown(savedAgain(file, lastResult));
        expect(next).toMatchObject({ names: shown(file).names, fit: true });
        if (!keepsShift) expect(next.note).toBeNull();
      }
    });

    it("are measured in the refined cell", () => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.1 + 0.19 / 6)], {});
      const a = file.workspace.refinement.bindings.find((b) => b.kind === "cellLength")?.parameterId;
      if (technique === "singleCrystal") return expect(a).toBeUndefined();
      const parameters = file.workspace.refinement.parameters.map((p) => (p.id === a ? { ...p, value: 7 } : p));
      expect(shown({ ...file, workspace: { ...file.workspace, refinement: { ...file.workspace.refinement, parameters } } as Workspace })).toMatchObject(parted(technique));
    });

    it.each<[string, Partial<StructureModel["cell"]>, number]>([
      ["a refined length of 0", {}, 0],
      ["a refined length that is not finite", {}, Infinity],
      ["a flat cell", { alpha: 120, beta: 120, gamma: 120 }, 6],
      ["an impossible cell", { alpha: 150, beta: 150, gamma: 150 }, 6],
      ["a loaded length of 0", { a: 0 }, 0],
    ])("are not close in a damaged cell, which opens as before: %s", (_, cell, refined) => {
      const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.11)], {});
      const model = { ...file.structures[0]!, cell: { ...file.structures[0]!.cell, ...cell } };
      const a = file.workspace.refinement.bindings.find((b) => b.kind === "cellLength")?.parameterId;
      const parameters = file.workspace.refinement.parameters.map((p) => (p.id === a ? { ...p, value: refined } : p));
      const damaged = { ...file, structures: [model], workspace: { ...file.workspace, refinement: { ...file.workspace.refinement, parameters } } as Workspace };
      // The single-crystal page refines no cell: only the loaded one can be damaged there.
      const whole = a === undefined && Object.keys(cell).length === 0;
      const { note, snapshot: { workspace } } = openSnapshot(damaged);
      if (whole) return expect(note).toBeNull();
      expect(note).toContain("Fe1 and Ni1 were treated as one site by mistake when this project was saved.");
      expect(workspace.refinement.lastResult !== undefined).toBe(technique === "powder");
    });

    it.each([6, 200])("stay joined when only a special position parts them, unless by over 0.2 Å: a = %s Å", (a) => {
      const file = project(technique, [atom("Fe1", 0.0004), atom("Ni1", 1.0013)], {}, { cell: { a } });
      const opened = shown({ ...file, structures: [{ ...file.structures[0]!, spaceGroup: buildSpaceGroup(2) }] });
      expect(opened).toEqual({ ...joined(), names: a === 6 || technique === "powder" ? ["Fe1+1"] : ["Fe1", "Ni1"] });
    });
  });

  it("are judged on the hand that the single-crystal page shows", () => {
    // Inverted, a shift of +0.01 brings Ni1 nearer to Fe1: 0.12 Å, not 0.24.
    const file = (inverted: boolean) => project("singleCrystal", [at("Fe1", 0.1), at("Ni1", 1.13)], { pos_Ni1_0: 0.01 }, { extra: { inverted } });
    expect(shown(file(true))).toEqual(joined());
    expect(shown(file(false))).toMatchObject(parted("singleCrystal"));
  });

  it.each([[1.14, -0.04, 0.48], [1.135, -0.035, 0.42]])("are not one site for a shift that would join them on the other hand: Ni1 at %s, moved by %s, %s Å apart", (x, shift) => {
    const file = (inverted: boolean) => project("singleCrystal", [at("Fe1", 0.1), at("Ni1", x)], { pos_Ni1_0: shift }, { extra: { inverted } });
    expect(shown(file(true))).toMatchObject(parted("singleCrystal"));
    expect(shown(savedAgain(file(true), lastResult))).toMatchObject({ note: null, names: ["Fe1", "Ni1"], fit: true });
    expect(shown(file(false))).toEqual(joined());
  });

  it("are not close on a page that cannot be built: inverted in P -1", () => {
    const file = project("singleCrystal", [at("Fe1", 0.1), at("Ni1", 1.11)], {}, { extra: { inverted: true } });
    const { note, snapshot: { workspace } } = openSnapshot({ ...file, structures: [{ ...file.structures[0]!, spaceGroup: buildSpaceGroup(2) }] });
    expect(note).toContain("Fe1 and Ni1 were treated as one site by mistake when this project was saved.");
    expect(workspace.refinement.lastResult).toBeUndefined();
  });

  it.each<[string, number, readonly [string, number, number][], readonly string[]]>([
    ["two", 2, [["Fe1", -0.0004, 0.5], ["Ni1", 1.0008, 0.18]], ["Fe1", "Ni1"]],
    ["three", 2, [["Fe1", 0.0011, 1 / 3], ["Ni1", -0.9998, 1 / 3], ["Co1", 0.0013, 1 / 3]], ["Co1", "Ni1", "Fe1"]],
  ])("leave the powder occupancies as saved beside the kept fit when a special position joins them: %s", (_, group, atoms, order) => {
    const loaded = atoms.map(([label, x, occupancy]) => ({ ...atom(label, x), occupancy }));
    const file = project("powder", loaded, {});
    const model = { ...file.structures[0]!, spaceGroup: buildSpaceGroup(group) };
    const spec = rows(file.workspace, model);
    const one = { ...model, sites: order.map((l) => ({ ...loaded.find((a) => a.label === l)!, position: [0, 0, 0] as const })) };
    const mag = buildMagneticModel(one, [0, 0, 0], order, model.spaceGroup.operations);
    const refinement = { parameters: [...spec.params, ...mag.params], bindings: [...spec.bindings, ...mag.bindings], lastResult };
    const saved = { ...file, structures: [model], workspace: { ...file.workspace, magnetic: mag.magnetic, refinement } as Workspace };
    const { note, structures, workspace, keepPowderRows } = open(saved);
    expect(note).toBeNull();
    const page = untouched(structures, workspace, keepPowderRows).refinement;
    const occupancies = (r: { readonly parameters: readonly RefinementParameter[] }) => r.parameters.filter((p) => p.kind === "occupancy").map((p) => [p.id, p.value, p.expression]);
    expect(occupancies(page)).toEqual(occupancies(refinement));
    expect(page.lastResult).toEqual(lastResult);
  });

  // Moments sit on the first phase alone: a project with them on another is refused.
  it.each([["pdf", -0.01], ["pdf", 0.01], ["powder", -0.01], ["powder", 0.01]] as const)("are judged by the shifts of their own phase, not those of a second one: %s, %s", (technique, shift) => {
    const file = project(technique, [at("Fe1", 0.1), at("Ni1", 1.13)], {});
    const first = file.structures[0]!;
    const second = { ...first, id: "second", name: "Second" };
    const two = technique === "pdf" ? buildMultiPhasePdfSpec([first, second], pdfWs.pattern) : rows(file.workspace, first, [second]);
    const row = (id: string) => two.bindings.find((b) => b.kind === "positionShift" && b.targetId === id && b.targetKey === "Ni1" && b.axis?.[0] === 1)!.parameterId;
    expect(row(first.id)).not.toBe(row("second"));
    const own = two.params.map((p) => (p.id === row(first.id) ? { ...p, value: shift } : p.id === row("second") ? { ...p, value: -shift } : p));
    const { parameters, bindings } = file.workspace.refinement;
    const refinement = { parameters: [...own, ...parameters.filter((p) => p.kind === "momentMode")], bindings: [...two.bindings, ...bindings.filter((b) => b.kind === "momentMode")] };
    // 0.03 of a = 6 Å is 0.18 Å: 0.12 Å with the shift of -0.01, 0.24 Å with +0.01.
    const { note } = open({ ...file, structures: [first, second], workspace: { ...file.workspace, refinement } as Workspace });
    if (shift < 0) expect(note).toBeNull(); else expect(note).toContain("CO: Fe1 and CO: Ni1 were treated as one site by mistake");
  });
});
