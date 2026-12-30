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
import { bundleSpeciesNotes, cifSpeciesNote, cifSymbols, pdfBundleSpeciesNotes } from "@/core/export/species";
import { modeCifSymbols } from "@/core/export/modeCif";
import { parseCif, parseCifWithSnaps, parseMagneticCif } from "@/parsers/cif";
import { export_bundle, parse_structure } from "@/mcp/tools";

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
  describe("partial species rows for the same label M1", () => {
    const fe3 = atom("M1", { element: "Fe", oxidationState: 3 });
    const fe57 = atom("M1", { element: "Fe", isotope: 57 }, 0.25);
    const fe = atom("M1", { element: "Fe" });
    const ni = atom("M1", { element: "Ni", isotope: 62 }, 0.25);
    const li = atom("M1", { element: "Li", isotope: 7 }, 0.5);

    function check(model: StructureModel, cif: string) {
      const { structure, symbolNote } = parseCifWithSnaps(cif);
      expect(structure.sites.map(s => s.position)).toEqual(model.sites.map(s => s.position));
      expect(speciesOf(structure)).toEqual(speciesOf(model));
      expect(symbolNote).toBeNull();
      expect(structure.sites.map(s => s.label)).toEqual(["M1", "M1b", "M1c"].slice(0, model.sites.length));
      expect(speciesOf(parseCif(structureToCif(structure)))).toEqual(speciesOf(model));
      expect(f2(structure, NEUTRON)).toBeCloseTo(f2(model, NEUTRON), 6);
    }

    it.each([[fe3, fe57], [fe57, fe3]])("Fe selects the neutral site, order %#", (a, b) => {
      const model = crystal(a, b);
      const cif = structureToCif(model);
      expect(cif).toContain("M1 Fe 57Fe");
      check(model, cif);
    });

    it("editing the species charge keeps the conflict on Fe even with Fe3+ present", () => {
      const model = crystal(fe57, fe3);
      const cif = structureToCif(model).replace("M1 Fe 57Fe", "M1 Fe 57Fe3+");
      const { structure, symbolNote } = parseCifWithSnaps(cif);
      expect(speciesOf(structure)).toEqual(speciesOf(model));
      expect(symbolNote).toBe("M1: MATERIA's own item says 57Fe3+, the type symbol Fe; read by the type symbol.");
    });

    for (const order of ["exported", "swapped"]) {
      it.each([
        [fe, ni, li], [fe, li, ni], [ni, fe, li],
        [ni, li, fe], [li, fe, ni], [li, ni, fe],
      ])(`⁶²Ni and ⁷Li, ${order} species rows, site order %#`, (a, b, c) => {
        const model = crystal(a, b, c);
        const cif = structureToCif(model);
        const swapped = cif.replace(/^( {2}M1 (?:Ni 62Ni|Li 7Li))\n( {2}M1 (?:Ni 62Ni|Li 7Li))$/m, "$2\n$1");
        expect(swapped).not.toBe(cif);
        check(model, order === "exported" ? cif : swapped);
      });
    }

    it.each([[fe, ni], [ni, fe]])("a lone ⁶²Ni row with or without the written symbol, order %#", (a, b) => {
      const model = crystal(a, b);
      const cif = structureToCif(model);
      check(model, cif);
      check(model, cif.replace("_materia_site_type_symbol\n", "").replace("M1 Ni 62Ni", "M1 62Ni"));
    });

    it("one row for two Ni sites stays with the original label", () => {
      const model = crystal(atom("M1", { element: "Ni" }), ni);
      const { structure, symbolNote } = parseCifWithSnaps(structureToCif(model));
      expect(speciesOf(structure)).toEqual([{ element: "Ni", isotope: 62 }, { element: "Ni" }]);
      expect(symbolNote).toBeNull();
    });
  });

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

  it.each<[string, Species, boolean, string, string, Species]>([
    ["a charge taken off", { element: "Fe", isotope: 57, oxidationState: 3 }, false, "Fe3+", "Fe", { element: "Fe", isotope: 57 }],
    ["another charge", { element: "Fe", isotope: 57, oxidationState: 3 }, false, "Fe3+", "Fe2+", { element: "Fe", isotope: 57, oxidationState: 2 }],
    ["another element", { element: "Li", isotope: 7, oxidationState: 1 }, false, "Li1+", "Na", { element: "Na" }],
    ["D made H", { element: "H", isotope: 2, oxidationState: 1 }, false, "D1+", "H1+", { element: "H", oxidationState: 1 }],
    ["D made H, no charge", { element: "H", isotope: 2 }, false, "D", "H", { element: "H" }],
    ["a charge in an X-ray file", { element: "Fe", oxidationState: 3 }, true, "Fe", "Fe2+", { element: "Fe", oxidationState: 2 }],
    ["another element in an X-ray file", { element: "Fe", oxidationState: 3 }, true, "Fe", "Mn", { element: "Mn" }],
  ])("%s by hand: the type symbol says what the site is", (_, species, xray, from, to, now) => {
    const cif = structureToCif(crystal(atom("X1", species)), { xray });
    expect(cif).toContain(`X1 ${from} 0`);
    expect(speciesOf(parseCif(cif.replace(`X1 ${from} 0`, `X1 ${to} 0`)))).toEqual([now]);
  });

  describe("MATERIA's own loop changed by hand: the type symbol decides the element and the charge, the loop adds an isotope of that element", () => {
    const fe = structureToCif(crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 })));
    const ignored = (own: string, symbol: string): string => `Fe1: MATERIA's own item says ${own}, the type symbol ${symbol}; read by the type symbol.`;

    it.each<[string, string, Species, string | null]>([
      ["agreeing: the isotope", "57Fe3+", { element: "Fe", isotope: 57, oxidationState: 3 }, null],
      ["agreeing, another isotope", "56Fe3+", { element: "Fe", isotope: 56, oxidationState: 3 }, null],
      ["another charge", "57Fe2+", { element: "Fe", isotope: 57, oxidationState: 3 }, "57Fe2+"],
      ["another element", "62Ni2+", { element: "Fe", oxidationState: 3 }, "62Ni2+"],
      ["another element of the same charge", "59Co3+", { element: "Fe", oxidationState: 3 }, "59Co3+"],
      ["deuterium", "2H", { element: "Fe", oxidationState: 3 }, "2H"],
    ])("%s", (_, own, now, said) => {
      expect(fe).toContain("Fe1 Fe3+ 57Fe3+");
      const cif = fe.replace("Fe1 Fe3+ 57Fe3+", `Fe1 Fe3+ ${own}`);
      const read = parseCifWithSnaps(cif);
      expect(speciesOf(read.structure)).toEqual([now]);
      expect(read.symbolNote).toBe(said === null ? null : ignored(said, "Fe3+"));
      expect(speciesOf(parseMagneticCif(cif).structure)).toEqual([now]);
      const mcp = parse_structure({ cif });
      expect(mcp.notes).toEqual(said === null ? undefined : [ignored(said, "Fe3+")]);
    });

    it("the type symbol changed to Fe: no charge, the isotope kept, and said", () => {
      const read = parseCifWithSnaps(fe.replace("Fe1 Fe3+ 0", "Fe1 Fe 0"));
      expect(speciesOf(read.structure)).toEqual([{ element: "Fe", isotope: 57 }]);
      expect(read.symbolNote).toBe(ignored("57Fe3+", "Fe"));
    });

    it("both D: another isotope or element in the loop does not change it", () => {
      const d = structureToCif(crystal(atom("Fe1", { element: "H", isotope: 2 })));
      for (const own of ["1H", "7Li", "H"]) {
        const read = parseCifWithSnaps(d.replace("Fe1 D 2H", `Fe1 D ${own}`));
        expect(f2(read.structure, NEUTRON)).toBeCloseTo(6.671 ** 2, 6);
        expect(read.symbolNote).toBe(ignored(own, "D"));
      }
    });

    it("a file without the column of written symbols: the same rule", () => {
      const cif = fe.replace("_materia_site_type_symbol\n", "").replace("Fe1 Fe3+ 57Fe3+", "Fe1 57Fe2+");
      expect(speciesOf(parseCif(cif))).toEqual([{ element: "Fe", isotope: 57, oxidationState: 3 }]);
    });

    const MARK = "_materia_species_symbols_neutral  yes\n";

    it("a neutron file of neutral ⁵⁷Fe whose item is given a charge: not believed, and said; the magnetic ion stays", () => {
      const cif = structureToCif(crystal(atom("Fe1", { element: "Fe", isotope: 57 })));
      expect(cif).not.toContain("_materia_species_symbols_neutral");
      const edited = cif.replace("Fe1 Fe 57Fe", "Fe1 Fe 57Fe3+");
      expect(edited).not.toBe(cif);
      for (const read of [parseCifWithSnaps(edited), parseMagneticCif(edited)]) {
        expect(speciesOf(read.structure)).toEqual([{ element: "Fe", isotope: 57 }]);
        expect(siteIonId(read.structure.sites[0]!)).toBe("Fe2");
        expect(read.symbolNote).toBe(ignored("57Fe3+", "Fe"));
      }
      expect(parseCifWithSnaps(cif).symbolNote).toBeNull();
    });

    it("an X-ray file says that its symbols are neutral, and only then is the item's charge believed", () => {
      const cif = structureToCif(crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 })), { xray: true });
      expect(cif.split(MARK)).toHaveLength(2);
      const whole = parseCifWithSnaps(cif);
      expect(speciesOf(whole.structure)).toEqual([{ element: "Fe", isotope: 57, oxidationState: 3 }]);
      expect(whole.symbolNote).toBeNull();
      // Without the line, or with another word in it: the type symbol, neutral.
      for (const other of [cif.replace(MARK, ""), cif.replace(MARK, "_materia_species_symbols_neutral  no\n"), cif.replace(MARK, "_materia_species_symbols_neutral  ?\n")]) {
        const read = parseCifWithSnaps(other);
        expect(speciesOf(read.structure)).toEqual([{ element: "Fe", isotope: 57 }]);
        expect(read.symbolNote).toBe(ignored("57Fe3+", "Fe"));
      }
      // The type symbol given a charge: it wins, in the marked file too.
      const standard = parseCifWithSnaps(cif.replace("Fe1 Fe 0", "Fe1 Fe2+ 0"));
      expect(speciesOf(standard.structure)).toEqual([{ element: "Fe", isotope: 57, oxidationState: 2 }]);
      expect(standard.symbolNote).toBe(ignored("57Fe3+", "Fe2+"));
      // Another element in the item is ignored there as well.
      const read = parseCifWithSnaps(cif.replace("Fe1 Fe 57Fe3+", "Fe1 Fe 62Ni2+"));
      expect(speciesOf(read.structure)).toEqual([{ element: "Fe" }]);
      expect(read.symbolNote).toBe(ignored("62Ni2+", "Fe"));
    });

    it("a charge of 0 written in the type symbol is a charge: it decides, in a marked file as in any other", () => {
      const cif = structureToCif(crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 })), { xray: true });
      // A bare symbol, as MATERIA writes it, leaves the charge to the item.
      expect(parseCifWithSnaps(cif.replace("Fe1 Fe 0", "Fe1 FE 0"))).toMatchObject({ structure: { sites: [{ element: "Fe", isotope: 57, oxidationState: 3 }] }, symbolNote: null });
      for (const symbol of ["Fe0+", "Fe0-", "Fe0", "Fe+0", "Fe2.5+"]) {
        for (const read of [parseCifWithSnaps, parseMagneticCif]) {
          const { structure, symbolNote } = read(cif.replace("Fe1 Fe 0", `Fe1 ${symbol} 0`));
          expect(speciesOf(structure), symbol).toEqual([{ element: "Fe", isotope: 57 }]);
          expect(siteIonId(structure.sites[0]!), symbol).toBe("Fe2");
          expect(symbolNote, symbol).toBe(ignored("57Fe3+", symbol));
        }
      }
    });

    it("the line is in every CIF of X-ray data and in no other: not in a neutron CIF, nor in an mCIF, beside whatever data", () => {
      const model = crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 }));
      const natural = crystal(atom("Ni1", { element: "Ni" }));
      const has = (cif: string): boolean => cif.includes("_materia_species_symbols_neutral");
      for (const m of [model, natural]) expect([has(structureToCif(m)), has(structureToCif(m, { xray: true }))]).toEqual([false, true]);
      // Nothing else is changed by it.
      expect(structureToCif(natural, { xray: true }).replace(`${MARK}\n`, "")).toBe(structureToCif(natural));
      const magnetic = { id: "mag", parentStructureId: "m", propagation: [[0, 0, 0]], moments: [{ siteLabel: "Fe1", components: [0, 0, 3], frame: "crystal" }] } as never;
      for (const xray of [false, true]) {
        const mcif = magneticStructureToMcif(model, magnetic, { xray });
        expect(has(mcif)).toBe(false);
        expect(speciesOf(parseMagneticCif(mcif).structure)).toEqual([{ element: "Fe", isotope: 57, oxidationState: 3 }]);
      }
      expect(has(text(gsas2Bundle(model, powder(XRAY)), "m.cif"))).toBe(true);
      expect(has(text(gsas2Bundle(model, powder(NEUTRON)), "m.cif"))).toBe(false);
    });

    it("several sites in one line, and no line for files as written", () => {
      const cif = structureToCif(crystal(atom("Fe1", { element: "Fe", isotope: 57, oxidationState: 3 }), atom("Li1", { element: "Li", isotope: 7 }, 0.5)));
      expect(parseCifWithSnaps(cif).symbolNote).toBeNull();
      expect(parseCifWithSnaps(cif.replace("57Fe3+", "57Fe2+").replace("7Li", "23Na")).symbolNote).toBe("Fe1, Li1: MATERIA's own item says 57Fe2+, 23Na, the type symbol Fe3+, Li; read by the type symbol.");
    });
  });

  it("“?” and “.” in MATERIA's own loop say nothing: the file is read, by its type symbols", () => {
    const cif = structureToCif(crystal(atom("X1", { element: "Fe", isotope: 57, oxidationState: 3 }), atom("X2", { element: "Li", isotope: 7 }, 0.5)));
    for (const nothing of ["?", "."]) {
      const back = parseCif(cif.replace("X1 Fe3+ 57Fe3+", `X1 ${nothing} ${nothing}`));
      expect(speciesOf(back)).toEqual([{ element: "Fe", oxidationState: 3 }, { element: "Li", isotope: 7 }]);
    }
  });

  it("the length of an isotope is there for another program: _atom_type_scat_length_neutron, fm, one for each type symbol", () => {
    const lengths = (cif: string): Record<string, string> => {
      const at = cif.indexOf("_atom_type_scat_source");
      return at < 0 ? {} : Object.fromEntries(cif.slice(at).split("\n").slice(1).filter((l) => /^ {2}\S/.test(l)).map((l) => l.trim().split(/\s+/).slice(0, 2) as [string, string]));
    };
    const ni = structureToCif(crystal(atom("Ni1", { element: "Ni", isotope: 62, oxidationState: 2 }), atom("O1", { element: "O" }, 0.5)));
    // |F|² of 62Ni by the item is 8.7² = 75.69; by the natural element 10.3² = 106.09.
    expect(lengths(ni)).toEqual({ "Ni2+": "-8.7", O: "5.803" });
    // Two species under one symbol have no one length.
    expect(lengths(structureToCif(crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5), atom("D1", { element: "H", isotope: 2 }, 0.3))))).toEqual({ Li: "?", D: "6.671" });
    expect(speciesOf(parseCif(ni))).toEqual([{ element: "Ni", isotope: 62, oxidationState: 2 }, { element: "O" }]);
    // X-ray data have none, and neither has a file whose symbols say all.
    expect(lengths(structureToCif(crystal(atom("Ni1", { element: "Ni", isotope: 62 })), { xray: true }))).toEqual({});
    expect(lengths(structureToCif(crystal(atom("D1", { element: "H", isotope: 2 }), atom("Fe1", { element: "Fe", oxidationState: 3 }, 0.5))))).toEqual({});
  });

  it.each(CASES)("beside X-ray data the symbol is the neutral element, H for ²H, and the file reads back whole: %s", (_, species) => {
    const model = crystal(atom("X1", species));
    const cif = structureToCif(model, { xray: true });
    expect(cif).toMatch(new RegExp(`^  X1 ${species.element === "D" ? "H" : species.element} 0\\.0`, "m"));
    expect(speciesOf(parseCif(cif))).toEqual([species]);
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
    expect(script).toContain("(phase, {'Li1': ('7', -2.22)}),");
    expect(script).toContain("_general['Isotope'][_type] = _mass");
    // Its fit reads the length from its own table: said, with the fit's, and the script prints where they differ.
    expect(text(files, "README.txt")).toContain("Li1 (7Li) -2.22 fm");
    expect(text(files, "README.txt")).toContain("GSAS-II's fit takes every length from its own table");
    expect(script).toContain("elif abs(10 * _own['SL'][0] - _b) > 0.01 * abs(_b):");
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
  const model = crystal(atom("D1", { element: "H", isotope: 2 }), atom("Li1", { element: "Li", isotope: 7 }, 0.5), atom("B1", { element: "B", isotope: 11 }, 0.2), atom("Ni1", { element: "Ni", isotope: 62 }, 0.3), atom("Ni2", { element: "Ni" }, 0.4), atom("Gd1", { element: "Gd", isotope: 160 }, 0.6), atom("Dy1", { element: "Dy", isotope: 160 }, 0.7), atom("Cd1", { element: "Cd", isotope: 113 }, 0.8));

  it.each([["powder", powder(NEUTRON)], ["time of flight", { ...powder({ kind: "neutron-tof" }), xUnit: "tof" as const }], ["single crystal", single]] as const)("gives FullProf the length of each isotope the fit used: %s", (_, data) => {
    const files = fullprofBundle(model, data, data.radiation.kind === "neutron-tof" ? { instrument: { kind: "tof", difC: 20000 } } : {});
    const b = lengthsOf(text(files, "m.pcr"));
    expect(b.D1).toBeCloseTo(6.671, 6);
    expect(b.Li1).toBeCloseTo(-2.22, 6);
    expect(b.B1).toBeCloseTo(6.65, 6);
    expect(b.Ni1).toBeCloseTo(-8.7, 6);
    expect(b.Gd1).toBeCloseTo(9.15, 6); // Sears: 160Gd 9.15
    expect(b.Dy1).toBeCloseTo(6.7, 6);
    expect(b.Cd1).toBeCloseTo(-8, 6);
    expect(b.Ni2).toBeUndefined();
    // A name too long for four characters starts with no element's symbol: C113 would be a carbon, D160 a deuterium.
    const pcr = text(files, "m.pcr");
    for (const label of ["Gd1", "Dy1", "Cd1"]) expect(new RegExp(`^${label} +(\\S+) `, "m").exec(pcr)![1]).toMatch(/^[QXZJ]\d{3}$/);
    expect(text(files, "README.txt")).toMatch(/Gd1 \(160Gd\) is [QXZJ]160, 9\.15 fm/);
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

it.each(["gsas2", "fullprof"] as const)("%s: an isotope without a neutron length stops the bundle, naming the site; X-ray data do not need one", (target) => {
  const model = crystal(atom("Na1", { element: "Na", isotope: 23 }), atom("O1", { element: "O" }, 0.5));
  const run = (radiation: Radiation) => () => (target === "gsas2" ? gsas2Bundle : fullprofBundle)(model, powder(radiation));
  expect(run(NEUTRON)).toThrow(`${target === "gsas2" ? "GSAS-II" : "FullProf"} bundle: Na1 (23Na) has no neutron scattering length in MATERIA's table (Sears 1992); the bundle is not written. Take the mass number off for the natural element.`);
  expect(run(XRAY)).not.toThrow();
});

it("the GSAS-II README names every isotope whose length GSAS-II computes from the wavelength", () => {
  const readme = text(gsas2Bundle(crystal(atom("Li1", { element: "Li", isotope: 7 })), powder(NEUTRON)), "README.txt").replace(/\s+/g, " ");
  // atmdata.AtmBlens, the entries with BW-LS that Sears lists too.
  expect(readme).toContain("(113Cd, 149Sm, 151Eu, 155Gd, 157Gd, 167Er, 168Yb, 176Lu, 239Pu, 240Pu)");
});

describe("what a format cannot hold is said", () => {
  it("a CIF: isotopes other than ²H are read by MATERIA alone", () => {
    expect(cifSpeciesNote("a.cif", crystal(atom("Li1", { element: "Li", isotope: 7 }), atom("D1", { element: "H", isotope: 2 })), cifSymbols(false))).toBe("“a.cif” names an isotope: Li1 (7Li). CIF has no item for it, so it is in MATERIA's own (_materia_site_species): another program reads the natural element, unless it takes the length in _atom_type_scat_length_neutron.");
    // Two isotopes of one symbol have no length there.
    expect(cifSpeciesNote("a.cif", crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5)), cifSymbols(false))).toBe("“a.cif” names isotopes: Li1 (6Li), Li2 (7Li). CIF has no item for them, so they are in MATERIA's own (_materia_site_species): another program reads the natural element.");
    // Some with a length and some without: each named.
    const some = crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5), atom("Ni1", { element: "Ni", isotope: 62 }, 0.3));
    expect(structureToCif(some)).toMatch(/^ {2}Li \? \?\n {2}Ni -8\.7 /m);
    expect(cifSpeciesNote("a.cif", some, cifSymbols(false))).toBe("“a.cif” names isotopes: Li1 (6Li), Li2 (7Li), Ni1 (62Ni). CIF has no item for them, so they are in MATERIA's own (_materia_site_species): another program reads the natural element for Li1, Li2; for Ni1 too, unless it takes the length in _atom_type_scat_length_neutron.");
    expect(cifSpeciesNote("a.cif", crystal(atom("D1", { element: "H", isotope: 2 }), atom("Fe1", { element: "Fe", oxidationState: 3 })), cifSymbols(false))).toBeNull();
  });

  it("a CIF of X-ray data, and a mode CIF: the charges too", () => {
    const model = crystal(atom("Fe1", { element: "Fe", oxidationState: 3 }), atom("D1", { element: "H", isotope: 2 }, 0.5), atom("O1", { element: "O" }, 0.3));
    expect(cifSpeciesNote("a.cif", model, cifSymbols(true))).toBe("“a.cif” names the neutral element alone for Fe1 (Fe3+), D1 (2H). The rest is in MATERIA's own item (_materia_site_species), which another program does not read.");
    expect(cifSpeciesNote("a_modes.cif", model, modeCifSymbols(false))).toBe("“a_modes.cif” names the neutral element alone for Fe1 (Fe3+). The rest is in MATERIA's own item (_materia_site_species), which another program does not read.");
    expect(cifSpeciesNote("a.cif", crystal(atom("O1", { element: "O" })), cifSymbols(true))).toBeNull();
  });

  it("an oxidation state that is not a whole number, in every format", () => {
    const model = crystal(atom("Fe1", { element: "Fe", oxidationState: 2.5 }));
    const said = "An oxidation state that is not a whole number is not written: Fe1 (Fe 2.5).";
    expect(structureToCif(model)).toMatch(/^ {2}Fe1 Fe 0/m);
    for (const xray of [true, false]) {
      expect(cifSpeciesNote("a.cif", model, cifSymbols(xray))).toBe(said);
      expect(pdfBundleSpeciesNotes([model], xray)).toEqual([said]);
      for (const t of ["gsas2", "fullprof"] as const) expect(bundleSpeciesNotes(t, [model], xray ? XRAY : NEUTRON)).toEqual([said]);
    }
  });

  it("GSAS-II: two isotopes of one atom type in a phase, and one it has no length for; the charges of X-ray data", () => {
    const mixed = crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Li2", { element: "Li", isotope: 7 }, 0.5));
    expect(bundleSpeciesNotes("gsas2", [mixed], NEUTRON)).toEqual(["GSAS-II holds one isotope for each atom type of a phase, and m has more of Li: Li1 (6Li), Li2 (7Li). They are written as the natural element."]);
    expect(bundleSpeciesNotes("gsas2", [crystal(atom("Li1", { element: "Li", isotope: 7 }), atom("Fe1", { element: "Fe", oxidationState: 3 }, 0.5))], NEUTRON)).toEqual([]);
    expect(bundleSpeciesNotes("gsas2", [crystal(atom("Pb1", { element: "Pb", isotope: 208 }))], NEUTRON)).toEqual(["GSAS-II has no scattering length for Pb1 (208Pb): written as the natural element."]);
    expect(bundleSpeciesNotes("gsas2", [crystal(atom("Fe1", { element: "Fe", oxidationState: 3 }))], XRAY)).toEqual(["The CIFs of X-ray data name the neutral element alone, as the fit has it, for Fe1 (Fe3+). The rest is in MATERIA's own item (_materia_site_species), which GSAS-II does not read."]);
    const out = export_bundle({ target: "gsas2", structure: mixed, pattern: powder(NEUTRON), parameters: [], bindings: [] });
    expect(out.notes).toEqual(bundleSpeciesNotes("gsas2", [mixed], NEUTRON));
    expect(text(gsas2Bundle(mixed, powder(NEUTRON)), "README.txt")).toContain(out.notes![0]);
    expect(export_bundle({ target: "gsas2", structure: crystal(atom("Ni1", { element: "Ni" })), pattern: powder(NEUTRON), parameters: [], bindings: [] })).not.toHaveProperty("notes");
  });

  it("FullProf: an imaginary part, and every charge", () => {
    const model = crystal(atom("Li1", { element: "Li", isotope: 6 }), atom("Fe1", { element: "Fe", oxidationState: 3 }, 0.5));
    const charge = "The .pcr names neutral atoms, and leaves out the charges of Fe1 (Fe3+). A magnetic phase needs the ion, to choose its form factor.";
    expect(bundleSpeciesNotes("fullprof", [model], NEUTRON)).toEqual(["FullProf takes the real part of a neutron scattering length alone: the imaginary part of Li1 (6Li), 0.261 fm, is left out.", charge]);
    expect(export_bundle({ target: "fullprof", structure: model, pattern: powder(NEUTRON), parameters: [], bindings: [] }).notes).toContain(charge);
    expect(bundleSpeciesNotes("fullprof", [model], XRAY)).toEqual(["The .pcr names the neutral element of Li1 (6Li), Fe1 (Fe3+). A magnetic phase needs the ion, to choose its form factor."]);
  });

  it("the PDFgui bundle: the .stru, and its CIFs", () => {
    const model = crystal(atom("Li1", { element: "Li", isotope: 7, oxidationState: 1 }));
    const [stru, charges, cif] = pdfBundleSpeciesNotes([model], false);
    expect(stru).toBe("The .stru and PDFgui's project name the element alone: Li1 (7Li). The PDFfit2 script sets the isotopes' scattering lengths; PDFgui takes the natural element's from its own table.");
    expect(charges).toBe("The .stru names neutral atoms: the charges of Li1 (7Li1+) are left out.");
    expect(cif).toBe("The bundle's CIFs name an isotope: Li1 (7Li). CIF has no item for it, so it is in MATERIA's own (_materia_site_species): another program reads the natural element, unless it takes the length in _atom_type_scat_length_neutron.");
    // X-ray data: the CIFs are neutral; an mCIF beside them writes Fe3+, and nothing is said of it.
    expect(pdfBundleSpeciesNotes([crystal(atom("Fe1", { element: "Fe", oxidationState: 3 }))], true)[1]).toBe("The bundle's CIFs name the neutral element alone for Fe1 (Fe3+). The rest is in MATERIA's own item (_materia_site_species), which another program does not read.");
    expect(pdfBundleSpeciesNotes([crystal(atom("Ni1", { element: "Ni" }))], false)).toEqual([]);
  });
});
