/**
 * An export keeps what a site is: its isotope and its oxidation state. They
 * were left out of every CIF and `.pcr`, so a deuterated structure read back
 * scattered as hydrogen: neutron |F|² of one ²H, 6.671² = 44.50 fm², came back
 * as 3.739² = 13.98.
 *
 * One atom at the origin of an empty cell, so |F|² is b² for a neutron. The
 * lengths are Sears' (1992), typed here: ²H 6.671, ⁷Li −2.22, ¹¹B 6.65, ⁶²Ni
 * −8.7, natural H −3.739, Li −1.90, Ni 10.3, Fe 9.45 fm.
 */
import { describe, expect, it } from "vitest";
import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { PowderPattern, Radiation, SingleCrystalDataset } from "@/core/diffraction/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import { siteIonId } from "@/core/magnetic/magneticIons";
import { magneticStructureToMcif, structureToCif } from "@/core/export/cif";
import { fullprofBundle, gsas2Bundle } from "@/core/export/bundle";
import { bundleSpeciesNotes, cifSpeciesNote } from "@/core/export/species";
import { parseCif, parseMagneticCif } from "@/parsers/cif";
import { export_bundle } from "@/mcp/tools";

type Species = Pick<AtomSite, "element" | "isotope" | "oxidationState">;
const atom = (label: string, s: Species, x = 0): AtomSite => ({ label, ...s, position: [x, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0 } });
const crystal = (...sites: AtomSite[]): StructureModel => ({
  id: "m", name: "m", cell: { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "P 1", number: 1, operations: [parseSymmetryOperation("x,y,z")] }, sites,
});
const NEUTRON: Radiation = { kind: "neutron", wavelength: 1.5 };
const XRAY: Radiation = { kind: "xray", wavelength: 1.5406 };
const f2 = (s: StructureModel, r: Radiation): number => nuclearStructureFactorSquared(s, r, 1, 1, 0);
const powder = (radiation: Radiation): PowderPattern => ({ id: "p", name: "p", xUnit: "twoTheta", radiation, points: [{ x: 10, yObs: 100 }, { x: 11, yObs: 120 }, { x: 12, yObs: 90 }] });
const single: SingleCrystalDataset = { id: "s", name: "s", radiation: NEUTRON, reflections: [{ h: 1, k: 1, l: 1, iObs: 250, sigma: 5 }] };
const text = (files: readonly { name: string; data: unknown }[], name: string): string => String(files.find((f) => f.name === name)!.data);
const speciesOf = (s: StructureModel): Species[] => s.sites.map(({ element, isotope, oxidationState }) => ({ element, ...(isotope !== undefined ? { isotope } : {}), ...(oxidationState !== undefined ? { oxidationState } : {}) }));

/** Species, its length (fm), the CIF type symbol. */
const CASES: [string, Species, number, string][] = [
  ["²H", { element: "H", isotope: 2 }, 6.671, "D"],
  ["²H with a charge", { element: "H", isotope: 2, oxidationState: 1 }, 6.671, "D1+"],
  ["D", { element: "D" }, 6.671, "D"],
  ["⁷Li", { element: "Li", isotope: 7 }, -2.22, "Li"],
  ["⁷Li⁺", { element: "Li", isotope: 7, oxidationState: 1 }, -2.22, "Li1+"],
  ["¹¹B", { element: "B", isotope: 11 }, 6.65, "B"],
  ["⁶²Ni²⁺", { element: "Ni", isotope: 62, oxidationState: 2 }, -8.7, "Ni2+"],
  ["natural H", { element: "H" }, -3.739, "H"],
  ["natural Li", { element: "Li" }, -1.9, "Li"],
  ["natural Ni", { element: "Ni" }, 10.3, "Ni"],
  ["Fe³⁺", { element: "Fe", oxidationState: 3 }, 9.45, "Fe3+"],
  ["O²⁻", { element: "O", oxidationState: -2 }, 5.803, "O2-"],
];

describe("a CIF read back is the same site", () => {
  it.each(CASES)("%s", (_, species, b, symbol) => {
    const model = crystal(atom("X1", species));
    expect(f2(model, NEUTRON)).toBeCloseTo(b * b, 6);
    const cif = structureToCif(model);
    expect(cif).toMatch(new RegExp(`^  X1 ${symbol.replace("+", "\\+")} 0\\.0`, "m"));
    const back = parseCif(cif);
    expect(speciesOf(back)).toEqual([species]);
    expect(f2(back, NEUTRON)).toBeCloseTo(b * b, 6);
    // X-rays see the element: the same before and after.
    if (species.element !== "D") expect(f2(back, XRAY)).toBe(f2(model, XRAY)); // the X-ray table has no D, before and after
    expect(siteIonId(back.sites[0]!)).toBe(siteIonId(model.sites[0]!));
  });

  it("two isotopes and the natural element of one structure, each its own; no mass number in a type symbol", () => {
    const model = crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5), atom("Li3", { element: "Li" }, 0.25));
    const cif = structureToCif(model);
    expect(speciesOf(parseCif(cif))).toEqual(speciesOf(model));
    // The CIF dictionary: digits in a type symbol "designate an oxidation state and must be followed by a + or -".
    expect(cif).not.toMatch(/^ {2}Li\d \d+Li.* 0\.\d/m);
  });

  it("the type symbol wins where the file was changed by hand", () => {
    const cif = structureToCif(crystal(atom("X1", { element: "Li", isotope: 7 })));
    expect(speciesOf(parseCif(cif.replace("X1 Li 0", "X1 Na 0")))).toEqual([{ element: "Na" }]);
    expect(speciesOf(parseCif(cif.replace("X1 Li 0", "X1 6Li1+ 0")))).toEqual([{ element: "Li", isotope: 6, oxidationState: 1 }]);
  });

  it("an mCIF too, in the magnetic cell of k = (½, 0, 0) as at k = 0: Fe3+ keeps its magnetic ion", () => {
    const model = crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 }), atom("D1", { element: "H", isotope: 2 }, 0.3));
    for (const k of [[0, 0, 0], [0.5, 0, 0]] as const) {
      const mcif = magneticStructureToMcif(model, { id: "mag", parentStructureId: "m", propagation: [k], moments: [{ siteLabel: "Fe1", components: [0, 0, 3], frame: "crystal" }] } as never);
      const back = parseMagneticCif(mcif).structure;
      for (const s of back.sites) expect(speciesOf(crystal(s))).toEqual([s.label.startsWith("Fe") ? { element: "Fe", isotope: 57, oxidationState: 3 } : { element: "H", isotope: 2 }]);
      expect(siteIonId(back.sites[0]!)).toBe("Fe3");
    }
  });
});

describe("a GSAS-II bundle", () => {
  const model = crystal(atom("D1", { element: "H", isotope: 2 }), atom("Li1", { element: "Li", isotope: 7, oxidationState: 1 }, 0.5), atom("Fe1", { element: "Fe", oxidationState: 3 }, 0.25));

  it("has type symbols GSAS-II reads, sets the isotope in the script, and reads back as the same sites", () => {
    const files = gsas2Bundle(model, powder(NEUTRON));
    const cif = text(files, "m.cif");
    // GSAS-II's reader takes "Li1+" as Li+1, and has no "7Li".
    expect(cif).toMatch(/^ {2}D1 D 0/m);
    expect(cif).toMatch(/^ {2}Li1 Li1\+ 0/m);
    expect(speciesOf(parseCif(cif))).toEqual(speciesOf(model));
    const script = text(files, "build_gpx.py");
    expect(script).toContain("(phase, {'Li1': '7'}),");
    expect(script).toContain("_general['Isotope'][_type] = _mass");
    expect(text(files, "README.txt")).toContain("Li1 (7Li)");
  });

  it("on X-ray data keeps the neutral atoms of the fit, and the species for MATERIA", () => {
    const files = gsas2Bundle(model, powder(XRAY));
    const cif = text(files, "m.cif");
    expect(cif).toMatch(/^ {2}Fe1 Fe 0/m);
    expect(speciesOf(parseCif(cif))).toEqual(speciesOf(model));
    expect(text(files, "build_gpx.py")).not.toContain("Isotope");
  });

  it("natural elements alone: no word of isotopes", () => {
    const files = gsas2Bundle(crystal(atom("Ni1", { element: "Ni" })), powder(NEUTRON));
    expect(files.map((f) => String(f.data)).join("\n")).not.toMatch(/isotope|_materia_/i);
  });
});

describe("a FullProf bundle", () => {
  /** b (fm) of every atom as FullProf takes it: the user length whose name is the atom's type, else none. */
  const lengthsOf = (pcr: string): Record<string, number | undefined> => {
    const lines = pcr.split("\n");
    const job = lines[lines.findIndex((l) => l.startsWith("!Job")) + 1]!.trim().split(/\s+/).map(Number);
    const at = lines.findIndex((l) => l.startsWith("! Additional scattering factors"));
    const given = at < 0 ? [] : lines.slice(at + 1, at + 1 + job[5]!).map((l) => ({ name: l.slice(0, 4).trim(), rest: l.slice(4).trim().split(/\s+/).map(Number) }));
    expect(given.length).toBe(job[5]);
    for (const g of given) expect(g.rest).toHaveLength(3);
    // Real length in 10⁻¹² cm; ITY 0: a length alone.
    const b = new Map(given.map((g) => [g.name, g.rest[0]! * 10]));
    return Object.fromEntries(lines.flatMap((l) => { const m = /^([A-Z][A-Za-z]*\d) +(\S+) +-?\d\.\d{5} /.exec(l); return m ? [[m[1]!, b.get(m[2]!)]] : []; }));
  };
  const model = crystal(atom("D1", { element: "H", isotope: 2 }), atom("Li1", { element: "Li", isotope: 7 }, 0.5), atom("B1", { element: "B", isotope: 11 }, 0.2), atom("Ni1", { element: "Ni", isotope: 62 }, 0.3), atom("Ni2", { element: "Ni" }, 0.4), atom("Gd1", { element: "Gd", isotope: 160 }, 0.6));

  it.each([["powder", powder(NEUTRON)], ["time of flight", { ...powder({ kind: "neutron-tof" }), xUnit: "tof" as const }], ["single crystal", single]] as const)("gives FullProf the length of each isotope the fit used: %s", (_, data) => {
    const files = fullprofBundle(model, data, data.radiation.kind === "neutron-tof" ? { instrument: { kind: "tof", difC: 20000 } } : {});
    const b = lengthsOf(text(files, "m.pcr"));
    expect(b.D1).toBeCloseTo(6.671, 6);
    expect(b.Li1).toBeCloseTo(-2.22, 6);
    expect(b.B1).toBeCloseTo(6.65, 6);
    expect(b.Ni1).toBeCloseTo(-8.7, 6);
    expect(b.Gd1).toBeCloseTo(9.15, 6); // Sears: 160Gd 9.15
    expect(b.Ni2).toBeUndefined();
    // Names of at most four characters, and the list after the excluded regions.
    expect(text(files, "m.pcr")).toMatch(/^LI7 {2}/m);
  });

  it("X-ray data, and natural elements: the file is as before", () => {
    const pcr = text(fullprofBundle(model, powder(XRAY)), "m.pcr");
    expect(pcr).not.toContain("Additional scattering factors");
    expect(pcr).toMatch(/^Li1 +Li /m);
    expect(text(fullprofBundle(crystal(atom("Ni1", { element: "Ni" })), powder(NEUTRON)), "m.pcr")).not.toContain("Additional scattering factors");
  });
});

describe("what a format cannot hold is said", () => {
  it("a CIF: isotopes other than ²H are read by MATERIA alone", () => {
    expect(cifSpeciesNote("a.cif", crystal(atom("Li1", { element: "Li", isotope: 7 }), atom("D1", { element: "H", isotope: 2 })))).toBe("“a.cif” names an isotope: Li1 (7Li). CIF has no item for it, so it is in MATERIA's own (_materia_site_species): another program reads the natural element.");
    expect(cifSpeciesNote("a.cif", crystal(atom("D1", { element: "H", isotope: 2 }), atom("Fe1", { element: "Fe", oxidationState: 3 })))).toBeNull();
  });

  it("GSAS-II: two isotopes of one atom type in a phase; FullProf: an imaginary part", () => {
    const mixed = crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5));
    expect(bundleSpeciesNotes("gsas2", [mixed], NEUTRON)).toEqual(["GSAS-II holds one isotope for each atom type of a phase, and m has more of Li: Li1 (6Li), Li2 (7Li). They are written as the natural element."]);
    expect(bundleSpeciesNotes("gsas2", [crystal(atom("Li1", { element: "Li", isotope: 7 }))], NEUTRON)).toEqual([]);
    expect(bundleSpeciesNotes("fullprof", [mixed], NEUTRON)).toEqual(["FullProf takes the real part of a neutron scattering length alone: the imaginary part of Li1 (6Li), 0.261 fm, is left out."]);
    for (const t of ["gsas2", "fullprof"] as const) expect(bundleSpeciesNotes(t, [mixed], XRAY)).toEqual([]);
    const out = export_bundle({ target: "gsas2", structure: mixed, pattern: powder(NEUTRON), parameters: [], bindings: [] });
    expect(out.notes).toEqual(bundleSpeciesNotes("gsas2", [mixed], NEUTRON));
    expect(export_bundle({ target: "gsas2", structure: crystal(atom("Ni1", { element: "Ni" })), pattern: powder(NEUTRON), parameters: [], bindings: [] })).not.toHaveProperty("notes");
  });
});
