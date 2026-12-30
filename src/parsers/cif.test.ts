import { describe, it, expect } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import { cifSu, parseCif, parseCifNumber, parseCifWithSnaps, parseMagneticCif, parseTypeSymbol } from "@/parsers/cif";
import { parseModeCif } from "@/parsers/modeCif";
import { applyParameters } from "@/core/workflow/apply";
import { parseShelxIns } from "@/parsers/shelxIns";
import { siteIonId } from "@/core/magnetic/magneticIons";
import { nuclearStructureFactor, nuclearStructureFactorSquared } from "@/core/diffraction/structureFactor";
import { EIGHT_PI_SQUARED } from "@/core/crystal/adp";
import { cellVolume } from "@/core/crystal/unitCell";
import { siteMultiplicity } from "@/core/crystal/symmetry";
import { buildSpaceGroup, SpaceGroupSettingError } from "@/core/crystal/spaceGroups";
import { dataExists, readData } from "@/testSupport/data";
import { syntheticMcif } from "@/testSupport/syntheticMcif";

const HEX_600K = "Mn3GaHexagonal_structure_600K_Final.cif";
const HEX_393K = "isothermal_hex/cifs/PG3_59283_393K.cif";
const has600 = dataExists(HEX_600K);
const has393 = dataExists(HEX_393K);

describe("parseCifNumber", () => {
  it("strips the esd in parentheses", () => {
    expect(parseCifNumber("5.41317(8)")).toBeCloseTo(5.41317, 5);
    expect(parseCifNumber("110.7594(18)")).toBeCloseTo(110.7594, 4);
    expect(parseCifNumber("90")).toBe(90);
  });
});

const neutron = { kind: "neutron", wavelength: 1.5 } as const;
const iron = `data_Fe
_cell_length_a 5
_cell_length_b 5
_cell_length_c 5
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_H-M_alt 'P 1'
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Fe1 0 0 0
`;

describe("repeated atom names", () => {
  const pair = iron.replace("_atom_site_fract_x", "_atom_site_type_symbol _atom_site_fract_x")
    .replace("Fe1 0 0 0", "Fe1 Fe 0 0 0\nFe1 Fe .2 0 0");
  const u = `loop_
_atom_site_aniso.label
_atom_site_aniso.U_11 _atom_site_aniso.U_22 _atom_site_aniso.U_33
_atom_site_aniso.U_12 _atom_site_aniso.U_13 _atom_site_aniso.U_23
`;
  const first = u + "Fe1 .01 .02 .03 0 0 0\n";
  const paired = first + "Fe1 .04 .05 .06 0 0 0\n";
  const species = `loop_
_materia_site_label _materia_site_species
Fe1 56Fe
Fe1 57Fe
`;
  const moments = `loop_
_space_group_symop_magn_operation.xyz
x,y,z,+1
loop_
_atom_site_moment.label _atom_site_moment.crystalaxis_z
Fe1 1
Fe1 2
`;

  it("keeps every field for distinct names, including the reader-specific cell uncertainties", () => {
    const site = { label: "Fe1", element: "Fe", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0 } };
    const structure = {
      id: "structure", name: "Fe", sites: [site],
      cell: { a: 5, b: 5, c: 5, alpha: 90, beta: 90, gamma: 90 },
      spaceGroup: buildSpaceGroup(1),
    };
    const text = iron.replace("_a 5", "_a 5(1)");
    const plain = { structure: { ...structure, cellSu: { a: 1 } }, snapped: [], symbolNote: null, numberNote: null };
    expect(parseCifWithSnaps(text)).toStrictEqual(plain);
    expect(parseCif(text)).toStrictEqual(plain.structure);
    expect(parseMagneticCif(text)).toStrictEqual({ ...plain, structure, magnetic: null });
    expect(parseShelxIns("CELL 1 5 5 5 90 90 90\nSFAC FE\nLATT -1\nFE1 1 0 0 0 11 0")).toStrictEqual({
      structure: { ...structure, id: "shelx", name: "shelx" }, snapped: [], leftAsRead: [],
      instructions: {
        title: "", wavelength: 1, basf: [], freeVariables: [], afix: new Map([["Fe1", 0]]),
        sharedU: [], ridingU: new Map(), notCarried: [],
      },
    });
  });

  const correctedHeader = pair.replace("Fe1 Fe .2", "Fe2 Fe .2") + `loop_
_iso_displacivemodenorm_id _iso_displacivemodenorm_value
1 1
loop_
_iso_deltacoordinate_id _iso_deltacoordinate_label
1 dx
loop_
_iso_coordinate_label _iso_coordinate_formula
Fe1_x -0.2+dx
Fe1_y 0
Fe1_z 0
Fe2_x dx
Fe2_y 0
Fe2_z 0
loop_
_iso_displacivemodematrix_row _iso_displacivemodematrix_col _iso_displacivemodematrix_value
1 1 1
loop_
_iso_displacivemode_ID _iso_displacivemode_label _iso_displacivemode_value
`;
  const modeHeader = correctedHeader.replaceAll("Fe2", "Fe1");
  const modeText = modeHeader + "1 shift .2\n";
  it("keeps repeated names for ordinary CIF and mCIF reads but refuses ambiguous modes", () => {
    const base = parseCif(iron);
    const structure = { ...base, sites: [...base.sites, { ...base.sites[0]!, position: [.2, 0, 0] }] };
    const plain = { structure, snapped: [], symbolNote: null, numberNote: null };
    expect(parseCifWithSnaps(modeText)).toStrictEqual(plain);
    expect(parseCif(modeText)).toStrictEqual(structure);
    expect(parseMagneticCif(modeText)).toStrictEqual({ ...plain, magnetic: null });
    expect(() => parseModeCif(modeText)).toThrow(/repeated atom labels \(Fe1\).*unique.*coordinate formula.*Fe1_x.*mode references/i);
  });

  it("names each repeated atom label once, even without matching formulas", () => {
    const text = modeText.replace(pair, pair + "O7 O 0 .1 0\nO7 O 0 .2 0\nO7 O 0 .3 0\nFe1b Fe 0 .4 0\n");
    expect(() => parseModeCif(text)).toThrow("repeated atom labels (Fe1, O7)");
  });

  it("rebuilds both positions after correcting the atom label and its coordinate references", () => {
    const text = correctedHeader + "1 shift .2\n";
    const structure = parseCif(text);
    const [first, second] = structure.sites;
    const axes = ["Fe1", "Fe2"].map(siteLabel => ({ siteLabel, axis: [1, 0, 0] }));
    const parsed = parseModeCif(text, "structure");
    expect(parsed).toStrictEqual({
      structure, symbolNote: null, numberNote: null, ignored: [], materia: false,
      set: {
        parentized: { ...structure, sites: [{ ...first, position: [-.2, 0, 0] }, { ...second, position: [0, 0, 0] }] },
        originShift: [0, 0, 0], totalAmplitude: .2, unpaired: [],
        amplitudeCells: { child: 1, parent: 1 },
        parameters: [{ id: "mode_1", label: "shift", kind: "positionShift", value: .2, initialValue: .2, fixed: false }],
        bindings: axes.map(({ siteLabel, axis }) => ({ parameterId: "mode_1", kind: "positionShift", targetId: "structure", targetKey: siteLabel, axis })),
        modes: [{ id: "mode_1", label: "shift", observedAmplitude: .2, axes, active: true, irrep: { label: "shift", k: [0, 0, 0], parentSite: "?" } }],
      },
    });
    const { parentized, bindings } = parsed.set;
    expect(applyParameters(parentized, bindings, { mode_1: .2 }).model.sites).toEqual(structure.sites);
  });

  it.each(["occupancy", "magnetic", "rotational", "strain"])("keeps names for populated %s mode IDs", kind => {
    const text = modeHeader + `stop_\nloop_\n_iso_${kind}mode_Id\n1\n`;
    expect(parseCif(text).sites.map(s => s.label)).toEqual(["Fe1", "Fe1"]);
    expect(() => parseModeCif(text)).toThrow("no displacive modes");
  });

  it("renames without mode rows despite the tag in comments, quotes, text and a label loop", () => {
    const text = modeHeader + `stop_
# _iso_displacivemode_id
_note '_iso_displacivemode_id'
_text
;
_iso_displacivemode_id
;
loop_
_iso_displacivemode_label _iso_magneticmode_label _iso_strainmode_id_extra _iso_custommode_id
shift spin 1 2
`;
    expect(() => parseModeCif(text)).toThrow("no displacive modes");
    for (const read of [parseCifWithSnaps, parseMagneticCif]) {
      const result = read(text);
      expect(result.structure.sites.map(s => s.label)).toEqual(["Fe1", "Fe1b"]);
      expect(result.labelNote).toBe("Another atom named Fe1 is now Fe1b.");
    }
  });

  it.each([
    ["no extra row", paired + species, "Fe1b", [.01, .04], [56, 57], []],
    ["an extra tensor", paired + "'Fe1b' .07 .08 .09 0 0 0", "Fe1c", [.01, .04], [], []],
    ["an incomplete tensor", u + "Fe1b .07 ? ? 0 0 0", "Fe1c", [], [], []],
    ["an extra species", species + '"Fe1b" 58Fe3+', "Fe1c", [], [56, 57], []],
    ["an extra moment", moments + "Fe1b 3", "Fe1c", [], [], [["Fe1", 1], ["Fe1c", 2]]],
    ["a coordinate formula", "loop_\n_iso_coordinate_label _iso_coordinate_formula\nFe1b_x 1/2", "Fe1c", [], [], []],
    ["literal case, charge and escapes", moments + "FE1B 3\nFe1+ 4\nFe1\\u0062 5", "Fe1b", [], [], [["Fe1", 1], ["Fe1b", 2]]],
    ["three rows for two sites", paired + "Fe1 .07 .08 .09 0 0 0\n" + species + "Fe1 58Fe\n" + moments + "Fe1 3", "Fe1b", [.07], [58], [["Fe1", 1], ["Fe1", 2], ["Fe1", 3]]],
    ["an unrecognised loop", "loop_\n_custom_atom\nFe1b", "Fe1c", [], [], []],
    ["a bond", "loop_\n_geom_bond_atom_site_label_1 _geom_bond_atom_site_label_2\nFe1 Fe1b", "Fe1c", [], [], []],
  ] as const)("pairs rows in file order with %s", (_, loops, second, u11, isotopes, expectedMoments) => {
    const { structure, magnetic, labelNote } = parseMagneticCif(pair + loops);
    const sites = structure.sites;
    const labels = sites.map(s => s.label);
    const matched = magnetic?.moments.filter(m => labels.includes(m.siteLabel)) ?? [];
    expect(sites.flatMap(s => s.adp.kind === "anisotropic" ? [s.adp.uAniso[0]] : [])).toEqual(u11);
    expect(sites.flatMap(s => s.isotope ?? [])).toEqual(isotopes);
    expect(matched.map(m => [m.siteLabel, m.components[2]])).toEqual(expectedMoments);
    expect(labels).toEqual(["Fe1", second]);
    expect(labelNote).toBe(`Another atom named Fe1 is now ${second}.`);
  });

  it("rejects a lone tensor without ADP types but keeps a lone isotope and moment on the first atom", () => {
    const extra = species.replace("Fe1 57Fe", "") + moments.replace("Fe1 2", "");
    expect(() => parseMagneticCif(pair + first + extra)).toThrow(/Fe1.*unique label/);
    const read = parseMagneticCif(pair + extra);
    expect(read.structure.sites.map(s => s.isotope)).toEqual([56, undefined]);
    expect(read.magnetic?.moments.map(m => m.siteLabel)).toEqual(["Fe1"]);
  });

  it("counts zero moments before skipping them and reserves names later in the file", () => {
    const text = syntheticMcif(0).replace("O1 O", "Mn1 Mn2+ .25 0 0 1 .4\nMn1b O");
    expect(parseMagneticCif(text + "Mn1 0 0 1\n").magnetic?.moments).toMatchObject([{ siteLabel: "Mn1c" }]);
  });

  it("gives 30 repeats distinct labels across z", () => {
    const read = parseCifWithSnaps(iron + "Fe1 .2 0 0\n".repeat(30));
    expect(new Set(read.structure.sites.map(s => s.label)).size).toBe(31);
    expect(read.structure.sites.at(-1)?.label).toBe("Fe1ae");
    expect(read.labelNote).toMatch(/and 24 more\.$/);
  });

  it("numbers names ending in a letter and lists just six changes", () => {
    const names = ["N", "N", "S", "S", "S", "N", "N2", "N", "N", "N", "N"];
    const rows = names.map((name, i) => `${name} ${i / 20} 0 0`).join("\n");
    const { structure, labelNote } = parseCifWithSnaps(iron.replace("Fe1 0 0 0", rows));
    expect(structure.sites.map(s => s.label)).toEqual(["N", "N3", "S", "S2", "S3", "N4", "N2", "N5", "N6", "N7", "N8"]);
    expect(structure.sites.map(s => s.element)).toEqual(names.map(n => n[0]));
    expect(labelNote?.match(/Another atom/g)).toHaveLength(6);
    expect(labelNote).toMatch(/N is now N6, and 2 more\.$/);
  });

  it("also separates sites named from their type when the label column is absent", () => {
    const text = iron.replace("_atom_site_label", "_atom_site_type_symbol").replace("Fe1 0 0 0", "N 0 0 0\nN .1 0 0");
    expect(parseCif(text).sites.map(s => s.label)).toEqual(["N", "N2"]);
  });
});

describe("CIF number fields", () => {
  it.each([
    ["0.2398(12)", 0.2398], [".5", 0.5], ["5.", 5], ["+0.25", 0.25],
    ["1.5E-2", 0.015], ["2.5e-1(3)", 0.25], ["0.333 (2)", 0.333],
    ["5.431(0.002)", 5.431], ["0.25(?)", 0.25], ["0.25()", 0.25], ["1(foo)", 1], ["1(old)", 1],
  ] as const)("reads %s unchanged and without a note", (raw, value) => {
    expect(parseCifNumber(raw)).toBe(value);
    expect(parseCifWithSnaps(iron.replace("Fe1 0", `Fe1 "${raw}"`)).numberNote).toBeNull();
  });

  it.each(["1.234,5", "0.25x", "1/0", "1/3x", "Infinity", "1e309", "1/2/3", "2/3(1)", "1(2)(3)", "1(2)3", "0x10", "?", "."])("refuses %s in a coordinate", (raw) => {
    expect(() => parseCif(iron.replace("Fe1 0", `Fe1 ${raw}`))).toThrow(`Fe1 _atom_site_fract_x "${raw}" is not a CIF number`);
  });

  it("refuses a fraction whose denominator overflows", () => {
    expect(() => parseCifNumber(`1/${"9".repeat(309)}`)).toThrow("is not a CIF number");
  });

  it("names the cell item and the value", () => {
    expect(() => parseCif(iron.replace("_a 5", "_a 5,431"))).toThrow('_cell_length_a "5,431" is not a CIF number');
    const read = parseCifWithSnaps(iron.replace("_a 5", "_a 10/2").replace("Fe1 0 0", "Fe1 -1/3 1.5D-2"));
    expect(read.structure.cell.a).toBe(5);
    expect(read.structure.sites[0]!.position).toEqual([-1 / 3, 0.015, 0]);
    expect(read.numberNote).toBe("Read _cell_length_a 10/2 as 5, Fe1 -1/3 as -0.33333, Fe1 1.5D-2 as 0.015.");
  });

  it("keeps small nonzero values in the note", () => {
    const read = parseCifWithSnaps(iron.replace("Fe1 0 0", "Fe1 1/1000000 -2D-6"));
    expect(read.numberNote).toBe("Read Fe1 1/1000000 as 0.000001, Fe1 -2D-6 as -0.000002.");
  });

  it("keeps distinct small coordinates in the note", () => {
    const read = parseCifWithSnaps(iron.replace("Fe1 0 0", "Fe1 4D-6 5D-6"));
    expect(read.structure.sites[0]!.position).toEqual([4e-6, 5e-6, 0]);
    expect(read.numberNote).toBe("Read Fe1 4D-6 as 0.000004, Fe1 5D-6 as 0.000005.");
  });

  it("gives one short note for many values", () => {
    const rows = ["Fe1", "Fe2", "Fe3"].map((label) => `${label} 1/3 2/3 1/4`).join("\n");
    const { numberNote } = parseCifWithSnaps(iron.replace("Fe1 0 0 0", rows));
    expect(numberNote).toMatch(/^Read Fe1 1\/3 as 0\.333.*Fe2 1\/4 as 0\.25 and 3 more\.$/);
  });

  it("reads optional numbers and magnetic moments with their site labels", () => {
    const text = syntheticMcif().replace("1 0.4", "1/2 4d-1").replace("Mn1 0 0 3", "Mn1 0 0 +2/3");
    const read = parseMagneticCif(text);
    expect(read.structure.sites[0]).toMatchObject({ occupancy: 0.5, adp: { bIso: 0.4 } });
    expect(read.magnetic!.moments[0]!.components).toEqual([0, 0, 2 / 3]);
    expect(read.numberNote).toContain("Mn1 +2/3 as 0.66667");
    expect(() => parseMagneticCif(text.replace("+2/3", "3x"))).toThrow('Mn1 _atom_site_moment.crystalaxis_z "3x"');
    expect(() => parseMagneticCif(text.replace("1/2 4d", "1/0 4d"))).toThrow('Mn1 _atom_site_occupancy "1/0"');
  });

  it("omits skipped zero moments from the note", () => {
    expect(parseMagneticCif(syntheticMcif().replace("Mn1 0 0 3", "Mn1 0 0 0D0")).numberNote).toBeNull();
  });

  it("gives Mg the same neutron intensities from fractions and decimals", () => {
    const mg = `data_Mg
_cell_length_a 3.209
_cell_length_b 3.209
_cell_length_c 5.211
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_H-M_alt 'P 63/m m c'
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Mg1 1/3 2/3 1/4
`;
    const { structure: fractions, numberNote } = parseCifWithSnaps(mg);
    expect(numberNote).toBe("Read Mg1 1/3 as 0.33333, Mg1 2/3 as 0.66667, Mg1 1/4 as 0.25.");
    const decimals = parseCif(mg.replace("1/3 2/3 1/4", "0.3333333 0.6666667 0.25"));
    // (1/3,2/3,1/4) and (2/3,1/3,3/4): phase difference 2π(1/3 + l/2).
    // |F(10l)|²/b² = 2 + 2 cos(2π(1/3 + l/2)) = 1, 3 for l = 0, 1.
    for (const l of [0, 1]) {
      const f2 = nuclearStructureFactorSquared(fractions, neutron, 1, 0, l);
      expect(f2).toBeCloseTo(5.375 ** 2 * (l === 0 ? 1 : 3), 10);
      expect(f2).toBeCloseTo(nuclearStructureFactorSquared(decimals, neutron, 1, 0, l), 10);
    }
  });
});

describe("anisotropic Fe in P 1", () => {
  const columns = (unit: string) => ["11", "22", "33", "12", "13", "23"].map((ij) => `_atom_site_aniso_${unit}_${ij}`).join("\n");
  const tensor = (unit: string, row: string): string => `loop_
_atom_site_aniso_label
${columns(unit)}
Fe1 ${row}
`;
  const typed = (type: string): string => type ? iron.replace("Fe1 0 0 0", `_atom_site_adp_type\nFe1 0 0 0 ${type}`) : iron;
  const u = tensor("U", "0.05 0.02 0.01 0 0 0");
  // Bii = 8π² Uii, rounded to eight decimal places.
  const bValues = "3.94784176(12) 1.57913670 0.78956835 0 0 0";
  const b = tensor("B", bValues);

  it.each([["", u], ["?", u], [".", u], ["Bani", b], ["", b]] as const)("uses the tensor with type '%s'", (type, loop) => {
    const model = parseCif(typed(type) + loop);
    // One Fe at the origin, |Q|/(2π) = 3/5 Å⁻¹ along each axis.
    // F² = 9.45² exp(−4π² × 0.36 × Uii) for Uii = 0.05, 0.02, 0.01 Å².
    expect(nuclearStructureFactorSquared(model, neutron, 3, 0, 0)).toBeCloseTo(43.88, 2);
    expect(nuclearStructureFactorSquared(model, neutron, 0, 3, 0)).toBeCloseTo(67.21, 2);
    expect(nuclearStructureFactorSquared(model, neutron, 0, 0, 3)).toBeCloseTo(77.47, 2);
    if (loop === b) expect(model.sites[0]!.su!.uAniso![0]).toBeCloseTo(12e-8 / (8 * Math.PI ** 2), 16);
  });

  it.each(["U", "B", "beta"])("keeps U_iso for an untyped zero %s tensor", (unit) => {
    const zero = tensor(unit, "0 0 0 0 0 0");
    const iso = iron.replace("Fe1 0 0 0", "_atom_site_U_iso_or_equiv\nFe1 0 0 0 0.03");
    for (const loop of [zero, tensor(unit, "0 0 0 ? ? ?"), tensor(unit, "0 ? 0 0 . 0")]) {
      expect(parseCif(iso + loop).sites[0]!.adp).toEqual({ kind: "isotropic", bIso: EIGHT_PI_SQUARED * 0.03 });
    }
  });

  const zero = "0 0 0 0 0 0";
  const partialB = "1.5791 1.5791 1.5791 ? ? ?";
  const partialU = "0.04 0.02 0.01 ? . ?";
  it.each([
    ["Bani", "", zero], ["Bani", zero, zero],
  ])("keeps B_iso for %s with U '%s' and B '%s'", (type, uRow, bRow) => {
    const hex = iron.replace("_a 5", "_a 3.2").replace("_b 5", "_b 3.2").replace("_c 5", "_c 5.2").replace("gamma 90", "gamma 120");
    const site = hex.replace("Fe1 0 0 0", `_atom_site_adp_type\n_atom_site_B_iso_or_equiv\nFe1 0 0 0 ${type} 1.5791`);
    const model = parseCif(site + (uRow ? tensor("U", uRow) : "") + tensor("B", bRow));
    // On hexagonal axes B12 = B11/2 for a sphere. F²(110) = 9.45² exp(−2B/a²).
    expect(nuclearStructureFactorSquared(model, neutron, 1, 1, 0)).toBeCloseTo(65.60, 2);
    expect(model.sites[0]!.adp).toEqual({ kind: "isotropic", bIso: 1.5791 });
  });

  it.each([["Bani", ""], ["Bani", zero], ["Uani", ""]])("uses partial B for %s with U '%s'", (type, uRow) => {
    const site = typed(type).replace("_atom_site_adp_type", "_atom_site_B_iso_or_equiv\n_atom_site_adp_type").replace("Fe1 0 0 0", "Fe1 0 0 0 1.5791");
    const { structure, numberNote } = parseCifWithSnaps(site + (uRow ? tensor("U", uRow) : "") + tensor("B", partialB));
    const d = 1.5791 / (8 * Math.PI ** 2);
    expect(structure.sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso: [d, d, d, 0, 0, 0] });
    expect(numberNote).toContain("Fe1 B_12");
  });

  const beta = tensor("BeTa", "0.030(1) 0.020(2) 0.010(3) -0.004(1) 0.002(2) 0.003(1)");
  const beta11 = expect.closeTo(0.03 * 25 / (2 * Math.PI ** 2), 12);
  it.each([
    ["Uiso", "Read Fe1b 1/50 as 0.02."],
    ["Uani", "Read Fe1 1/50 as 0.02, Fe1b 1/50 as 0.02."],
  ])("names each site using a shared tensor after %s", (first, note) => {
    const pair = typed(first) + "Fe1 .2 0 0 Uani\n";
    expect(parseCifWithSnaps(pair + tensor("U", "1/50 .05 .06 0 0 0")).numberNote).toBe(note);
  });

  const correction = "Give each atom site a unique label and use the same label on its corresponding tensor row.";
  const twoU = u + "Fe1 .04 .05 .06 0 0 0\n";
  const twoB = b + "Fe1 1 2 3 0 0 0\n";
  const twoBeta = (beta + "Fe1 .01 .02 .03 0 0 0\n").replaceAll("_aniso_", "_aniso.");
  const repeated = ([first, ...rest]: readonly string[]) =>
    typed(first!) + rest.map((type, i) => `Fe1 ${(i + 1) / 5} 0 0 ${type}\n`).join("");

  it.each([
    ["Uani", twoU], ["BaNi", twoB], ["beta", twoBeta], ["BeTaAnI", twoBeta], ["?", twoU], [".", twoB],
  ])("refuses two tensors for one eligible %s site in any position", (type, loop) => {
    for (const index of [1, 0, 2]) {
      const types = ["Uiso", "Uiso", "Uiso"];
      types[index] = type;
      const text = repeated(types) + loop;
      expect(() => parseCif(text)).toThrow(/tensor.*Fe1.*unique.*label/i);
      expect(() => parseMagneticCif(text + "loop_\n_space_group_symop_magn_operation.xyz\nx,y,z,+1\n")).toThrow(/tensor.*Fe1.*unique.*label/i);
    }
  });

  it("lists each affected label once across tensor tables", () => {
    const atoms = repeated(["Uiso", "Uani", "Uiso"]) + "Fe2 .1 0 0 ?\nFe2 .3 0 0 Uiso\nFe2 .5 0 0 Biso\nFe2 .7 0 0 beta\n";
    const tables = twoU + twoB + twoBeta.replaceAll("Fe1", "Fe2") + "Fe2 1 2 3 0 0 0\n";
    expect(() => parseCif(atoms + tables)).toThrow(new Error(
      `Ambiguous tensor rows for the sites with anisotropic or unknown ADP types named Fe1, Fe2. ${correction}`
    ));
  });

  const threeAniso = "Fe1 .2 0 0 Uani\nFe1 .4 0 0 Uani\nFe1 .6 0 0 Uani\n";
  it("rejects two tensors for three explicit owners and reads the corrected labels", () => {
    expect(() => parseCif(typed("Uiso") + threeAniso + twoU)).toThrow(
      "Too few tensor rows for the explicitly anisotropic sites named Fe1. " +
      "Give each atom site a unique label and use the same label on its corresponding tensor row.",
    );
    const corrected = typed("Uiso") + "Fe2 .2 0 0 Uani\nFe3 .4 0 0 Uani\nFe4 .6 0 0 Uani\n";
    const rows = u.replace("Fe1", "Fe4") + "Fe2 .04 .05 .06 0 0 0\n";
    const sites = parseCif(corrected + rows).sites;
    expect(sites.map(s => s.adp.kind === "anisotropic" ? s.adp.uAniso[0] : null)).toEqual([null, .04, null, .05]);
  });

  it("names all ambiguous labels in mCIF with the older type tag and dotted beta columns", () => {
    const atoms = typed("Uiso").replace("_atom_site_adp_type", "_atom_site_thermal_displace_type")
      + threeAniso.replaceAll("Uani", "Bani") + "Mn2 .1 0 0 beta\nMn2 .3 0 0 BeTaAnI\nMn2 .5 0 0 beta\n";
    const rows = twoBeta + "O1 1 2 3 0 0 0\nMn2 1 2 3 0 0 0\nMn2 4 5 6 0 0 0\n";
    expect(() => parseMagneticCif(atoms + rows)).toThrow("sites named Fe1, Mn2.");
  });

  it("leaves repeated names and tensors alone when mode IDs are present", () => {
    const text = typed("Uiso") + threeAniso + twoU + "loop_\n_iso_displacivemode_id\n1\n";
    const sites = parseCif(text).sites;
    expect(sites.map(s => s.label)).toEqual(["Fe1", "Fe1", "Fe1", "Fe1"]);
    expect(sites.map(s => s.adp.kind === "anisotropic" ? s.adp.uAniso[0] : null)).toEqual([null, .04, .04, .04]);
  });

  it.each([
    [["Uani", "Uani", "Uani"], "", [null, null, null]],
    [["Uani", "Uani", "Uani"], "loop_\n_atom_site_aniso_label _atom_site_aniso_type_symbol\nFe1 Fe\nFe1 Fe\n", [null, null, null]],
    [["Uani", "Uani", "Uani"], "loop_\n_atom_site_moment.label _atom_site_moment.crystalaxis_z\nFe1 1\nFe1 2\n", [null, null, null]],
    [["Uani", "Uani", "Uani"], u, [.05, .05, .05]],
    [["Uiso", "Uani"], tensor("U", ".04 .05 .06 0 0 0"), [null, .04]],
    [["Uani", "Uani"], u, [.05, .05]],
    [["Biso", "Bani"], b, [null, expect.closeTo(.05, 9)]],
    [["beta", "BeTaAnI"], beta.replaceAll("_aniso_", "_aniso."), [beta11, beta11]],
    [["Uani", "other"], u, [.05, null]],
    [["Uani", "Uiso"], u, [.05, null]],
    [["Uiso", "Uani", "Uani"], twoU, [null, .05, .04]],
    [["Bani", "Biso", "Bani"], twoB, [expect.closeTo(.05, 9), null, 1 / EIGHT_PI_SQUARED]],
    [["beta", "BeTaAnI", "Uiso"], twoBeta, [beta11, expect.closeTo(.01 * 25 / (2 * Math.PI ** 2), 12), null]],
    [["Uani", "Uiso", "Uani"], twoU + "Fe1 .03 .02 .01 0 0 0\n", [.05, null, .03]],
    [["Uiso", "Uani", "Uiso"], twoU + "Fe1 .03 .02 .01 0 0 0\n", [null, .04, null]],
    [["Uani", "Uiso", "Uiso"], twoU + "Fe1 .03 .02 .01 0 0 0\nFe1 .02 .02 .01 0 0 0\n", [.02, null, null]],
    [["Uiso", "Biso", "other"], twoU, [null, null, null]],
    [["Uiso", "Uani", "Uiso"], u + b, [null, .05, null]],
    [["Uiso", "Uani", "Uiso"], "loop_\n_atom_site_aniso.label _atom_site_aniso.U_11_su\nFe1 1\nFe1 2\n", [null, null, null]],
  ] as const)("pairs tensor rows for repeated Fe1 sites typed %j", (types, loop, u11) => {
    const atoms = repeated(types);
    const sites = parseCif(atoms.replace("_atom_site_adp_type", "_atom_site_thermal_displace_type") + loop).sites;
    expect(sites.map(s => s.adp.kind === "anisotropic" ? s.adp.uAniso[0] : null)).toEqual(u11);
  });

  it.each(["U", "B", "beta"])("pairs a lone dotted %s tensor and its uncertainties with the only eligible site", unit => {
    const loop = tensor(unit, ".04(2) .05 .06 0 0 0").replaceAll("_aniso_", "_aniso.");
    const divisor = unit === "U" ? 1 : unit === "B" ? EIGHT_PI_SQUARED : 2 * Math.PI ** 2 / 25;
    for (const [first, second, owner] of [["Uiso", "?", 1], ["?", "Uiso", 0], ["other", ".", 1]] as const) {
      const atoms = typed(first) + `Fe1 .2 0 0 ${second}\n`;
      const sites = parseMagneticCif(atoms + loop).structure.sites;
      const adp = sites[owner]!.adp;
      expect(adp.kind === "anisotropic" && adp.uAniso[0]).toBeCloseTo(.04 / divisor, 12);
      expect(sites[owner]!.su?.uAniso?.[0]).toBeCloseTo(.02 / divisor, 12);
      expect(sites[1 - owner]!.adp.kind).toBe("isotropic");
      expect(sites[1 - owner]!.su?.uAniso).toBeUndefined();
    }
  });

  it.each([["?", "Uani"], ["Uani", "."]])("pairs eligible %s and %s in order around Uiso", (first, last) => {
    const atoms = typed(first) + `Fe1 .2 0 0 Uiso\nFe1 .4 0 0 ${last}\n`;
    const sites = parseCif(atoms + twoU).sites;
    expect(sites.map(s => s.adp.kind === "anisotropic" ? s.adp.uAniso[0] : null)).toEqual([.05, null, .04]);
  });

  it.each([["Uani", "?"], ["?", "Uani"], ["?", "."]])("rejects one tensor for %s and %s", (first, last) => {
    const atoms = typed(first) + `Fe1 .2 0 0 ${last}\n`;
    expect(() => parseCif(atoms.replace("_atom_site_adp_type", "_atom_site_thermal_displace_type") + u))
      .toThrow(new Error(`Too few tensor rows for the sites with anisotropic or unknown ADP types named Fe1. ${correction}`));
  });

  it("names every ambiguous label once across tensor loops and skips auxiliary labels", () => {
    const atoms = typed("?") + "Fe1 .2 0 0 .\nNi1 .4 0 0 Uani\nNi1 .6 0 0 ?\n";
    expect(parseCif(atoms + "loop_\n_atom_site_aniso_label\nFe1\n").sites).toHaveLength(4);
    expect(parseCif(atoms + "loop_\n_atom_site_aniso.label _atom_site_aniso.U_11_su\nFe1 .01\n").sites).toHaveLength(4);
    const loops = (beta + "Ni1 .01 .02 .03 0 0 0\n").replaceAll("_aniso_", "_aniso.") + b;
    expect(() => parseCif(atoms + loops)).toThrow(new Error(`Too few tensor rows for the sites with anisotropic or unknown ADP types named Fe1, Ni1. ${correction}`));
  });

  it("rejects two tensors for three explicitly anisotropic sites", () => {
    const atoms = typed("Uani") + "Fe1 .2 0 0 Uani\nFe1 .4 0 0 Uani\n";
    expect(() => parseCif(atoms + twoU)).toThrow(new Error(`Too few tensor rows for the explicitly anisotropic sites named Fe1. ${correction}`));
  });

  it("pairs repeated Uani sites by row count, including empty and excess rows", () => {
    const pair = typed("Uani") + "Fe1 .2 0 0 Uani\n";
    const full = parseCif(pair + twoU);
    expect(full.sites.map(s => s.adp.kind === "anisotropic" && s.adp.uAniso[0])).toEqual([.05, .04]);
    for (const extra of ["Fe1 ? ? ? ? ? ?\n", "Fe1 1 2 3 0 0 0\nFe1 4 5 6 0 0 0\n"]) {
      expect(parseCif(pair + u + extra).sites[1]!.adp.kind).toBe("isotropic");
    }
  });

  it("treats beta and betaani as untyped sites", () => {
    for (const type of ["beta", "BeTaAnI"]) {
      expect(parseCif(typed(type) + beta).sites[0]!.adp).toEqual(parseCif(iron + beta).sites[0]!.adp);
    }
  });

  it("refuses tensor columns of one kind split across loops", () => {
    for (const unit of ["U", "B", "beta"]) {
      const prefix = `_atom_site_aniso_${unit}_`;
      const header = "loop_\n_atom_site_aniso_label\n";
      const diag = `${header}${prefix}11 ${prefix}22 ${prefix}33\nFe1 1 2 3\n`;
      const cross = `${header}${prefix}12\nFe1 .01\n`;
      expect(() => parseCif(iron + diag + cross)).toThrow(new RegExp(`${unit}.*loops`));
    }
  });

  it("groups missing terms by atom and limits both notes to six atoms", () => {
    const labels = Array.from({ length: 8 }, (_, i) => `Fe${i + 1}`);
    const sites = iron.replace("Fe1 0 0 0", labels.map((l) => `${l} 0 0 0`).join("\n"));
    const rows = tensor("beta", "").replace("Fe1 ", labels.map((l) => `${l} 1 2 3 ? ? 0`).join("\n"));
    const { numberNote } = parseCifWithSnaps(sites + rows);
    expect(numberNote).toContain("Fe1 beta_12, beta_13 as 0");
    expect(numberNote?.match(/and 2 more/g)).toHaveLength(2);
    expect(numberNote).not.toMatch(/Fe[78]/);
  });

  it("converts triclinic beta and its uncertainties and gives the direct neutron F²", () => {
    const triclinic = iron.replace("_b 5", "_b 6").replace("_c 5", "_c 7")
      .replace("alpha 90", "alpha 75").replace("beta 90", "beta 103").replace("gamma 90", "gamma 112");
    const { structure, numberNote } = parseCifWithSnaps(triclinic + beta);
    const site = structure.sites[0]!;
    if (site.adp.kind !== "anisotropic") throw new Error("missing tensor");
    // Reciprocal lengths from face area / volume, independent of the reader.
    const a = 75 * Math.PI / 180, b = 103 * Math.PI / 180, g = 112 * Math.PI / 180;
    const volume = 5 * 6 * 7 * Math.sqrt(1 - Math.cos(a) ** 2 - Math.cos(b) ** 2 - Math.cos(g) ** 2
      + 2 * Math.cos(a) * Math.cos(b) * Math.cos(g));
    const x = 6 * 7 * Math.sin(a) / volume, y = 5 * 7 * Math.sin(b) / volume, z = 5 * 6 * Math.sin(g) / volume;
    const values = [0.03, 0.02, 0.01, -0.004, 0.002, 0.003];
    const errors = [0.001, 0.002, 0.003, 0.001, 0.002, 0.001];
    for (const [i, product] of [x * x, y * y, z * z, x * y, x * z, y * z].entries()) {
      const divisor = 2 * Math.PI ** 2 * product;
      expect(site.adp.uAniso[i]).toBeCloseTo(values[i]! / divisor, 13);
      expect(site.su!.uAniso![i]).toBeCloseTo(errors[i]! / divisor, 13);
    }
    // A single Fe at the origin. No U or cell enters the expected F².
    for (const [h, k, l] of [[3, 0, 0], [1, 2, -1], [-2, 1, 3], [1, 1, 1]] as const) {
      const t = Math.exp(-(0.03 * h ** 2 + 0.02 * k ** 2 + 0.01 * l ** 2
        + 2 * (-0.004 * h * k + 0.002 * h * l + 0.003 * k * l)));
      expect(nuclearStructureFactorSquared(structure, neutron, h, k, l)).toBeCloseTo((9.45 * t) ** 2, 10);
    }
    expect(numberNote).toMatch(/beta/i);
    expect(numberNote).toContain("Fe1");
  });

  it("names every selected beta and zero even after several readings", () => {
    const sites = iron.replace("Fe1 0 0 0", "Fe1 1/3 1/3 1/3\nFe2 1/3 1/3 1/3");
    const rows = tensor("beta", partialU) + "Fe2 1 2 3 ? ? ?\n";
    const { numberNote } = parseCifWithSnaps(sites + rows);
    expect(numberNote).toMatch(/converted beta.*Fe1.*Fe2/i);
    expect(numberNote).toContain("Fe2 beta_12, beta_13, beta_23 as 0");
  });

  it("prefers complete U then B then beta before partial rows", () => {
    for (const complete of [u + b, b]) {
      const { structure, numberNote } = parseCifWithSnaps(iron + beta + complete);
      expect(structure.sites[0]!.adp).toMatchObject({ kind: "anisotropic", uAniso: [expect.closeTo(0.05, 9), expect.closeTo(0.02, 9), expect.closeTo(0.01, 9), 0, 0, 0] });
      expect(numberNote).toBeNull();
    }
    const read = parseCifWithSnaps(typed("Uani") + tensor("U", "? 2 3 0 0 0") + tensor("B", partialB) + beta);
    expect(read.numberNote).toMatch(/beta/i);
    expect(read.numberNote).not.toContain("_atom_site_aniso_");
  });

  it("selects partial rows in U, B, beta order and keeps the supplied cross terms", () => {
    const rows = tensor("beta", "? 2 3 4 5 6") + tensor("B", partialB) + tensor("U", ".01 .02 .03 ? -.001(2) .003");
    const { structure, numberNote } = parseCifWithSnaps(iron + rows);
    expect(structure.sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso: [0.01, 0.02, 0.03, 0, -0.001, 0.003] });
    expect(structure.sites[0]!.su!.uAniso![4]).toBeCloseTo(0.002, 13);
    expect(numberNote).toBe("Read Fe1 U_12 as 0.");
  });

  it("converts dotted beta in a magnetic CIF only for the atoms using it", () => {
    const rows = beta.replaceAll("_aniso_", "_aniso.").replace("Fe1", "Mn1");
    const read = parseMagneticCif(syntheticMcif() + rows + "O1 ? . ? . ? .\n");
    expect(read.structure.sites[0]!.adp.kind).toBe("anisotropic");
    expect(read.structure.sites[1]!.adp).toEqual({ kind: "isotropic", bIso: 0.6 });
    expect(read.numberNote).toContain("Mn1");
    expect(read.numberNote).not.toContain("O1");
  });

  it.each(["U", "B", "beta"])("refuses a missing %s diagonal by atom and item", (unit) => {
    for (const type of ["", "Uani", "Bani"]) {
      const loop = tensor(unit, "1 2 3 0 0 0");
      const absent = loop.replace(`_atom_site_aniso_${unit}_11\n`, "").replace("Fe1 1 ", "Fe1 ");
      for (const [text, ij] of [[absent, "11"], [loop.replace(" 2 ", " ? "), "22"], [loop.replace(" 3 ", " . "), "33"]] as const) {
        expect(() => parseCif(typed(type) + text)).toThrow(`Fe1 _atom_site_aniso_${unit}_${ij}`);
        expect(parseCifWithSnaps(typed("Biso") + text).numberNote).toBeNull();
      }
    }
  });

  it.each(["U", "B", "beta"])("fills missing %s cross terms and names each one", (unit) => {
    const loop = tensor(unit, "1 2 3 ? .").replace(`_atom_site_aniso_${unit}_23\n`, "");
    const divisor = unit === "U" ? 1 : unit === "B" ? 8 * Math.PI ** 2 : 2 * Math.PI ** 2 / 25;
    for (const type of ["", "Uani", "Bani"]) {
      const { structure, numberNote } = parseCifWithSnaps(typed(type) + loop);
      expect(structure.sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso: [
        expect.closeTo(1 / divisor, 12), expect.closeTo(2 / divisor, 12), expect.closeTo(3 / divisor, 12), 0, 0, 0,
      ] });
      expect(numberNote).toContain(`Fe1 ${unit}_12, ${unit}_13, ${unit}_23 as 0`);
    }
  });

  it.each([
    [zero, "", [0, 0, 0, 0, 0, 0]], [zero, zero, [0, 0, 0, 0, 0, 0]],
    [partialU, "", [0.04, 0.02, 0.01, 0, 0, 0]],
  ] as const)("keeps the Uani U row '%s' with B '%s'", (uRow, bRow, uAniso) => {
    const model = parseCif(typed("Uani") + tensor("U", uRow) + (bRow ? tensor("B", bRow) : ""));
    expect(model.sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso });
  });

  it.each(["U", "B"])("keeps the isotropic value when every %s cell is missing", (unit) => {
    const site = iron.replace("Fe1 0 0 0", `_atom_site_adp_type\n_atom_site_${unit}_iso_or_equiv\nFe1 0 0 0 ${unit}ani 0.03`);
    const model = parseCif(site + tensor(unit, "? . ? . ? ."));
    expect(model.sites[0]!.adp).toEqual({ kind: "isotropic", bIso: unit === "U" ? EIGHT_PI_SQUARED * 0.03 : 0.03 });
  });

  it.each([
    ["", zero], ["Uani", "? ? ? ? ? ?"], ["Uani", zero], ["Bani", zero], ["Uani", partialU],
  ])("uses nonzero B for type '%s' and U row '%s'", (type, values) => {
    const model = parseCif(typed(type) + `loop_
_atom_site_aniso_label
${columns("U")}
${columns("B")}
Fe1 ${values} ${bValues}
`);
    expect(model.sites[0]!.adp).toEqual({
      kind: "anisotropic",
      uAniso: [expect.closeTo(0.05, 9), expect.closeTo(0.02, 9), expect.closeTo(0.01, 9), 0, 0, 0],
    });
  });

  it("uses an untyped tensor with a nonzero last component", () => {
    expect(parseCif(iron + tensor("U", "0 0 0 0 0 0.01")).sites[0]!.adp).toEqual({
      kind: "anisotropic", uAniso: [0, 0, 0, 0, 0, 0.01],
    });
  });

  it("checks unused anisotropic values without listing them", () => {
    const text = typed("Uiso") + tensor("U", "5D-2 2D-2 1D-2 0 0 0");
    expect(() => parseCif(text.replace("5D-2", "5x"))).toThrow('Fe1 _atom_site_aniso_U_11 "5x"');
    expect(parseCifWithSnaps(text).numberNote).toBeNull();
  });

  it("checks both isotropic columns but notes only the chosen values", () => {
    const text = iron.replace("Fe1 0 0 0", "_atom_site_U_iso_or_equiv\n_atom_site_B_iso_or_equiv\nFe1 0 0 0 0.02 1.5D0");
    expect(() => parseCif(text.replace("1.5D0", "1x"))).toThrow('Fe1 _atom_site_B_iso_or_equiv "1x"');
    expect(parseCifWithSnaps(text).numberNote).toBeNull();
    expect(parseCifWithSnaps(text.replace("0.02", "?")).numberNote).toBe("Read Fe1 1.5D0 as 1.5.");
  });

  it.each([["U", "2D-2"], ["B", "4D0"]])("notes the selected tensor alone and checks unused %s_iso", (unit, value) => {
    const site = iron.replace("Fe1 0 0 0", `_atom_site_${unit}_iso_or_equiv\nFe1 0 0 0 ${value}`);
    expect(() => parseCif(site.replace(value, "4x") + u)).toThrow(`Fe1 _atom_site_${unit}_iso_or_equiv "4x"`);
    const text = site + u.replace("0.05", "5D-2") + tensor("B", "4D0 2 1 0 0 0");
    expect(parseCifWithSnaps(text).numberNote).toBe("Read Fe1 5D-2 as 0.05.");
  });

  it.each([
    ["Uani", tensor("B", "4 2 1 0 0 0"), [4, 2, 1, 0, 0, 0].map((x) => x / EIGHT_PI_SQUARED)],
    ["Bani", u, [0.05, 0.02, 0.01, 0, 0, 0]],
  ] as const)("uses the other tensor when %s has no matching row", (type, loop, uAniso) => {
    expect(parseCif(typed(type) + loop).sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso });
  });

  it.each(["Uani", "Bani"])("prefers U and its uncertainties to B for %s", (type) => {
    const site = parseCif(typed(type) + b + u.replace("0.05", "0.04(2)")).sites[0]!;
    expect(site.adp).toEqual({ kind: "anisotropic", uAniso: [0.04, 0.02, 0.01, 0, 0, 0] });
    expect(site.su!.uAniso).toEqual([0.02, 0, 0, 0, 0, 0]);
  });

  it("chooses a complete tensor per site in a mixed loop", () => {
    const sites = iron + "Fe2 0.5 0.5 0.5\n";
    const [one, two] = parseCif(sites + `loop_
_atom_site_aniso_label
${columns("U")}
${columns("B")}
Fe1 0.05 0.02 0.01 0 0 0  9 9 9 0 0 0
Fe2 ? ? ? ? ? ?  1 2 3 4 5 6(2)
`).sites;
    expect(one!.adp).toEqual({ kind: "anisotropic", uAniso: [0.05, 0.02, 0.01, 0, 0, 0] });
    expect(two!.adp).toEqual({ kind: "anisotropic", uAniso: [1, 2, 3, 4, 5, 6].map((x) => x / (8 * Math.PI ** 2)) });
    expect(two!.su!.uAniso![5]).toBeCloseTo(2 / (8 * Math.PI ** 2), 12);
  });

  it("respects an isotropic type and checks bad numbers", () => {
    for (const type of ["Uiso", "Biso", "other"]) expect(parseCif(typed(type) + u).sites[0]!.adp.kind).toBe("isotropic");
    for (const loop of [u, b]) {
      expect(parseCif(typed("Uiso") + loop.replace("0 0 0", "? ? .")).sites[0]!.adp.kind).toBe("isotropic");
      expect(() => parseCif(iron + loop.replace("0 0 0", "0 0x 0"))).toThrow(/Fe1 _atom_site_aniso_[UB]_13 "0x"/);
    }
  });
});

describe("the su's a CIF gives", () => {
  it("reads each number's su in its own units", () => {
    expect(cifSu("0.2398(12)")).toBeCloseTo(0.0012, 12);
    expect(cifSu("0.20888(6)")).toBeCloseTo(0.00006, 12);
    expect(cifSu("-0.0094(15)")).toBeCloseTo(0.0015, 12);
    expect(cifSu("125(12)")).toBe(12);
    expect(cifSu("1.2e-3(4)")).toBeCloseTo(0.0004, 12);
    expect(cifSu("1.2D-3(4)")).toBeCloseTo(0.0004, 12);
    expect(cifSu("0.5")).toBe(0);
    expect(cifSu("?")).toBe(0);
    expect(cifSu(undefined)).toBe(0);
  });

  it("keeps them beside the values loaded, for comparing a re-refinement's esds", () => {
    const m = parseCif(`data_x
_cell_length_a 6.2256(8)
_cell_length_b 12.9136(15)
_cell_length_c 17.444(2)
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 21 21 21'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_U_iso_or_equiv
_atom_site_adp_type
_atom_site_occupancy
Al1 Al 0.2398(12) 0.4290(9) 0.0350(5) 0.0260(8) Uani 0.844(2)
H1' H 0.014(3) 0.440(2) 0.0373(16) 0.031 Uiso 1
O9 O 0.5 0 0 0.02 Uiso 1
loop_
_atom_site_aniso_label
_atom_site_aniso_U_11
_atom_site_aniso_U_22
_atom_site_aniso_U_33
_atom_site_aniso_U_23
_atom_site_aniso_U_13
_atom_site_aniso_U_12
Al1 0.0313(10) 0.0283(11) 0.019(2) -0.0054(13) -0.0038(11) -0.0005(9)
`, "x");
    const [al, h, o] = m.sites;
    expect(al!.su!.position.map((x) => Number(x.toFixed(6)))).toEqual([0.0012, 0.0009, 0.0005]);
    expect(al!.su!.occupancy).toBeCloseTo(0.002, 12);
    expect(al!.su!.uIso).toBeCloseTo(0.0008, 12);
    // In the CIF's order U11 U22 U33 U23 U13 U12, kept as U11 U22 U33 U12 U13 U23.
    expect(al!.su!.uAniso!.map((x) => Number(x.toFixed(6)))).toEqual([0.001, 0.0011, 0.002, 0.0009, 0.0011, 0.0013]);
    expect(h!.su).toMatchObject({ position: [0.003, 0.002, expect.closeTo(0.0016, 10)], occupancy: 0, uIso: 0 });
    // None given, none kept.
    expect(o!.su).toBeUndefined();
  });
});

describe("parseCif — anisotropic ADP loop", () => {
  it("attaches _atom_site_aniso_U_ij tensors to Uani sites", () => {
    const model = parseCif(`data_test
_cell_length_a  10
_cell_length_b  10
_cell_length_c  10
_cell_angle_alpha  90
_cell_angle_beta   90
_cell_angle_gamma  90
loop_
  _space_group_symop_operation_xyz
  'x,y,z'
loop_
  _atom_site_label
  _atom_site_type_symbol
  _atom_site_fract_x
  _atom_site_fract_y
  _atom_site_fract_z
  _atom_site_occupancy
  _atom_site_adp_type
  _atom_site_U_iso_or_equiv
  Nb1 Nb 0 0 0 1 Uani 0.002
  Se1 Se 0.25 0.25 0.25 1 Uiso 0.003
loop_
  _atom_site_aniso_label
  _atom_site_aniso_U_11
  _atom_site_aniso_U_22
  _atom_site_aniso_U_33
  _atom_site_aniso_U_12
  _atom_site_aniso_U_13
  _atom_site_aniso_U_23
  Nb1 0.002 0.003 0.004 0.0001 0.0002 0.0003
`);
    const nb = model.sites.find((s) => s.label === "Nb1")!;
    expect(nb.adp.kind).toBe("anisotropic");
    if (nb.adp.kind === "anisotropic") expect(nb.adp.uAniso).toEqual([0.002, 0.003, 0.004, 0.0001, 0.0002, 0.0003]);
    const se = model.sites.find((s) => s.label === "Se1")!;
    expect(se.adp.kind).toBe("isotropic");
  });
});

describe("parseCif — isotropic displacement parameter column", () => {
  const cifWith = (adpHeader: string, adpValue: string): string => `data_test
_cell_length_a  4
_cell_length_b  4
_cell_length_c  4
_cell_angle_alpha  90
_cell_angle_beta   90
_cell_angle_gamma  90
loop_
  _space_group_symop_operation_xyz
  'x,y,z'
loop_
  _atom_site_label
  _atom_site_type_symbol
  _atom_site_fract_x
  _atom_site_fract_y
  _atom_site_fract_z
  _atom_site_occupancy${adpHeader}
  Mn1 Mn 0 0 0 1${adpValue}
`;

  it("reads _atom_site_B_iso_or_equiv verbatim (it is already B, not U)", () => {
    const model = parseCif(cifWith("\n  _atom_site_B_iso_or_equiv", " 0.47"));
    const mn = model.sites[0]!;
    expect(mn.adp.kind).toBe("isotropic");
    if (mn.adp.kind === "isotropic") expect(mn.adp.bIso).toBeCloseTo(0.47, 12);
  });

  it("converts _atom_site_U_iso_or_equiv with B = 8π²U", () => {
    const model = parseCif(cifWith("\n  _atom_site_U_iso_or_equiv", " 0.006"));
    const mn = model.sites[0]!;
    if (mn.adp.kind === "isotropic") expect(mn.adp.bIso).toBeCloseTo(8 * Math.PI * Math.PI * 0.006, 12);
  });

  // Precedence when a file carries both and both are populated: U is the
  // refined quantity in the modern dialects, so a stale/bogus B column must
  // never win. (Salvaged from an independent pass at this fix in the
  // elated-albattani worktree, which pinned the same rule.)
  it("prefers U_iso over B_iso when both columns carry a value", () => {
    const model = parseCif(cifWith("\n  _atom_site_U_iso_or_equiv\n  _atom_site_B_iso_or_equiv", " 0.01 999"));
    const mn = model.sites[0]!;
    if (mn.adp.kind === "isotropic") expect(mn.adp.bIso).toBeCloseTo(EIGHT_PI_SQUARED * 0.01, 10);
  });

  it("falls back to the B column when this row's U_iso is the CIF null marker", () => {
    const model = parseCif(cifWith("\n  _atom_site_U_iso_or_equiv\n  _atom_site_B_iso_or_equiv", " ? 0.8"));
    const mn = model.sites[0]!;
    if (mn.adp.kind === "isotropic") expect(mn.adp.bIso).toBeCloseTo(0.8, 12);
  });

  // No column at all: B_iso = 0 is a MISSING ADP, not a cold one. The parser
  // must not invent a default — callers warn instead (see zeroAdpWarning).
  it("leaves B_iso = 0 when the loop carries no ADP column", () => {
    const model = parseCif(cifWith("", ""));
    const mn = model.sites[0]!;
    expect(mn.adp.kind).toBe("isotropic");
    if (mn.adp.kind === "isotropic") expect(mn.adp.bIso).toBe(0);
  });
});

describe("parseCif — space group from H-M name only (no symop loop)", () => {
  // A CIF that names the group but lists no symmetry operations (e.g. the 11-BM
  // NAC file) must resolve the full group from the built-in table, not silently
  // fall back to P1 — that collapse gave wrong |F|² and an unfittable pattern.
  it("resolves 'I 21 3' (#199) to all 24 operations", () => {
    const model = parseCif(`data_nac
_cell_length_a  10.2514
_cell_length_b  10.2514
_cell_length_c  10.2514
_cell_angle_alpha  90
_cell_angle_beta   90
_cell_angle_gamma  90
_symmetry_space_group_name_H-M  "I 21 3"
loop_
  _atom_site_type_symbol
  _atom_site_label
  _atom_site_fract_x
  _atom_site_fract_y
  _atom_site_fract_z
  _atom_site_occupancy
  Al Al1 0.24768 0.24768 0.24768 1.0
`);
    expect(model.spaceGroup.number).toBe(199);
    expect(model.spaceGroup.operations).toHaveLength(24);
  });

  const cifWith = (symmetry: string, cell = "10 10 10 90 90 90", atoms = "Al Al1 0 0 0 1.0"): string => {
    const [a, b, c, al, be, ga] = cell.split(" ");
    return `data_x
_cell_length_a  ${a}
_cell_length_b  ${b}
_cell_length_c  ${c}
_cell_angle_alpha  ${al}
_cell_angle_beta   ${be}
_cell_angle_gamma  ${ga}
${symmetry}
loop_
  _atom_site_type_symbol
  _atom_site_label
  _atom_site_fract_x
  _atom_site_fract_y
  _atom_site_fract_z
  _atom_site_occupancy
  ${atoms}
`;
  };

  it.each(["'P n m a", "P n m a'", `"'P n m a'"`])("resolves %s without a symmetry loop", (symbol) => {
    const { spaceGroup } = parseCif(cifWith(`_symmetry_space_group_name_H-M  ${symbol}`));
    expect(spaceGroup.hermannMauguin).toBe("P n m a");
    expect(spaceGroup.operations).toHaveLength(8);
  });

  it("rejects an unknown symbol instead of falling back to P1", () => {
    expect(() => parseCif(cifWith(`_symmetry_space_group_name_H-M  "Zz 99 9"`))).toThrow(/CIF space group: Unknown space group "Zz 99 9"/);
  });

  it("rejects a CIF with no space-group information at all", () => {
    expect(() => parseCif(cifWith(""))).toThrow(/No space-group information/);
  });

  it("reads a CIF with no symmetry as P 1 only when asked, every listed atom kept", () => {
    // diffpy-style output: the whole cell, no symbol, no operations.
    const text = cifWith("", "4 4 4 90 90 90", "Ni Ni1 0 0 0 1.0\n  Ni Ni2 0.5 0.5 0 1.0");
    const p1 = parseCif(text, "ni", { spaceGroupSetting: "P 1" });
    expect(p1.spaceGroup.number).toBe(1);
    expect(p1.spaceGroup.operations).toHaveLength(1);
    expect(p1.sites.map((s) => s.label)).toEqual(["Ni1", "Ni2"]);
    // The magnetic reader takes the same choice.
    expect(parseMagneticCif(text, "ni", { spaceGroupSetting: "P 1" }).structure.spaceGroup.number).toBe(1);
  });

  it("reads a diffpy mCIF as P 1 although its moment loop leaves symmform unfilled", () => {
    // diffpy declares five moment columns and writes four values per row.
    // Without BNS operations no magnetic model is built, so that loop is
    // never read and cannot fail the file.
    const moments = `loop_
  _atom_site_moment.label
  _atom_site_moment.crystalaxis_x
  _atom_site_moment.crystalaxis_y
  _atom_site_moment.crystalaxis_z
  _atom_site_moment.symmform
  Ni1  0.5  0.0  0.0
  Ni2 -0.5  0.0  0.0
`;
    const text = cifWith("", "4 4 4 90 90 90", "Ni Ni1 0 0 0 1.0\n  Ni Ni2 0.5 0.5 0 1.0") + moments;
    const { structure, magnetic } = parseMagneticCif(text, "ni", { spaceGroupSetting: "P 1" });
    expect(structure.spaceGroup.number).toBe(1);
    expect(structure.sites).toHaveLength(2);
    expect(magnetic).toBeNull();
  });

  it("rejects 'F d -3 m' without operations: origin choice 1 or 2 must be stated", () => {
    let err: unknown;
    try {
      parseCif(cifWith(`_symmetry_space_group_name_H-M  'F d -3 m'`, "5.431 5.431 5.431 90 90 90", "Si Si1 0.125 0.125 0.125 1.0"));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SpaceGroupSettingError);
    expect((err as SpaceGroupSettingError).candidates.map((c) => c.symbol)).toEqual(["F d -3 m:1", "F d -3 m:2"]);
    // A number alone is just as ambiguous.
    expect(() => parseCif(cifWith(`_space_group_IT_number  227`))).toThrow(SpaceGroupSettingError);
  });

  it("expands origin-2 coordinates correctly when the setting is explicit", () => {
    const si = "Si Si1 0.125 0.125 0.125 1.0";
    for (const symmetry of [
      `_symmetry_space_group_name_H-M  'F d -3 m:2'`,
      `_symmetry_space_group_name_H-M  'F d -3 m Z'`, // ICSD
      `_space_group_name_H-M_alt  'F d -3 m'
_space_group_name_Hall  '-F 4vw 2vw 3'`,
    ]) {
      const model = parseCif(cifWith(symmetry, "5.431 5.431 5.431 90 90 90", si));
      expect(model.spaceGroup.hermannMauguin, symmetry).toBe("F d -3 m:2");
      expect(siteMultiplicity(model.spaceGroup.operations, model.sites[0]!.position), symmetry).toBe(8);
    }
    // Explicit operations stay authoritative and need no symbol at all.
    const ops = buildSpaceGroup("F d -3 m:2").operations.map((o) => `  '${o.xyz}'`).join("\n");
    const withOps = parseCif(cifWith(`_symmetry_space_group_name_H-M  'F d -3 m'\nloop_\n  _symmetry_equiv_pos_as_xyz\n${ops}`, "5.431 5.431 5.431 90 90 90", si));
    expect(siteMultiplicity(withOps.spaceGroup.operations, withOps.sites[0]!.position)).toBe(8);
  });

  it("takes the user's choice among the settings an ambiguous symbol fits", () => {
    const text = cifWith(`_symmetry_space_group_name_H-M  'F d -3 m'`, "5.431 5.431 5.431 90 90 90", "Si Si1 0.125 0.125 0.125 1.0");
    const o2 = parseCif(text, "si", { spaceGroupSetting: "F d -3 m:2" });
    expect(o2.spaceGroup.hermannMauguin).toBe("F d -3 m:2");
    expect(siteMultiplicity(o2.spaceGroup.operations, o2.sites[0]!.position)).toBe(8);
    expect(parseCif(text, "si", { spaceGroupSetting: "F d -3 m:1" }).spaceGroup.hermannMauguin).toBe("F d -3 m:1");
    // A choice the CIF's symbol does not fit is refused.
    expect(() => parseCif(text, "si", { spaceGroupSetting: "F m -3 m" })).toThrow(/not one the space group fits/);
  });

  it("decides hexagonal vs rhombohedral axes of an R group from the cell", () => {
    const hex = parseCif(cifWith(`_symmetry_space_group_name_H-M  'R -3 m'`, "4.9 4.9 12.1 90 90 120"));
    expect(hex.spaceGroup.hermannMauguin).toBe("R -3 m:H");
    expect(hex.spaceGroup.operations).toHaveLength(36);
    const rh = parseCif(cifWith(`_symmetry_space_group_name_H-M  'R -3 m'`, "5.2 5.2 5.2 57 57 57"));
    expect(rh.spaceGroup.hermannMauguin).toBe("R -3 m:R");
    expect(rh.spaceGroup.operations).toHaveLength(12);
  });

  it("rejects a Hall symbol or number that contradicts the H-M symbol", () => {
    expect(() => parseCif(cifWith(`_symmetry_space_group_name_H-M  'F d -3 m:1'\n_symmetry_space_group_name_Hall  '-F 4vw 2vw 3'`))).toThrow(/contradicts/);
    expect(() => parseCif(cifWith(`_symmetry_space_group_name_H-M  'P n m a'\n_symmetry_Int_Tables_number  14`))).toThrow(/contradicts/);
  });

  it("resolves a non-standard setting by its own symbol, not by its number", () => {
    // Previously the number won and "P 1 21/n 1" was built as P 1 21/c 1.
    const model = parseCif(cifWith(`_symmetry_space_group_name_H-M  'P 1 21/n 1'\n_symmetry_Int_Tables_number  14`, "5 6 7 90 101 90"));
    expect(model.spaceGroup.hermannMauguin).toBe("P 1 21/n 1");
    expect(model.spaceGroup.operations.map((o) => o.xyz)).toContain("-x+1/2,y+1/2,-z+1/2");
  });
});

// Read only when present; the `as StructureModel` is safe because the tests in
// this suite are skipped (never dereference `model`) when the file is absent.
describe.skipIf(!has600)("parseCif — GSAS-II Mn₃Ga hexagonal (600 K)", () => {
  const model = (has600 ? parseCif(readData(HEX_600K), "mn3ga") : null) as StructureModel;

  it("reads the unit cell", () => {
    expect(model.cell.a).toBeCloseTo(5.42215, 5);
    expect(model.cell.c).toBeCloseTo(4.375658, 5);
    expect(model.cell.gamma).toBe(120);
  });

  it("cell volume matches the CIF's own _cell_volume (111.408 Å³)", () => {
    expect(cellVolume(model.cell)).toBeCloseTo(111.408, 2);
  });

  it("reads the space group and all 24 symmetry operations", () => {
    expect(model.spaceGroup.hermannMauguin).toContain("P 63/m m c");
    expect(model.spaceGroup.operations).toHaveLength(24);
  });

  it("reads the two atom sites with occupancies and positions", () => {
    expect(model.sites).toHaveLength(2);
    const mn = model.sites.find((s) => s.label === "Mn1")!;
    expect(mn.element).toBe("Mn");
    expect(mn.position[0]).toBeCloseTo(0.16393, 5);
    expect(mn.occupancy).toBeCloseTo(0.978, 3);
    // U_iso 0.0142 → B_iso = 8π²·U_iso.
    expect(mn.adp.kind).toBe("isotropic");
  });

  it("derived multiplicities match the CIF's stated values (Mn1=6, Ga1=2)", () => {
    const ops = model.spaceGroup.operations;
    const mn = model.sites.find((s) => s.label === "Mn1")!;
    const ga = model.sites.find((s) => s.label === "Ga1")!;
    expect(siteMultiplicity(ops, mn.position)).toBe(mn.multiplicity ?? 6);
    expect(siteMultiplicity(ops, ga.position)).toBe(ga.multiplicity ?? 2);
    expect(mn.multiplicity).toBe(6);
    expect(ga.multiplicity).toBe(2);
  });
});

describe.skipIf(!has393)("parseCif — GSAS-II refined series CIF (hex 393 K)", () => {
  const model = (has393 ? parseCif(readData(HEX_393K), "hex-393") : null) as StructureModel;

  it("reads the refined cell with esd notation stripped", () => {
    expect(model.cell.a).toBeCloseTo(5.41317, 5);
    expect(model.cell.c).toBeCloseTo(4.36462, 5);
  });

  it("cell volume matches the CIF value 110.7594 Å³", () => {
    expect(cellVolume(model.cell)).toBeCloseTo(110.7594, 2);
  });
});

/**
 * Real-world CIF quirks that used to break loading (regression for the ICSD /
 * FullProf-style NiTe2O5 file): multiple `data_` blocks, `?` (unknown) in a
 * numeric field, and the `_atom_site_thermal_displace_type` spelling of the
 * ADP-type tag. Kept inline so it runs without the gitignored data/ fixtures.
 */
const MULTIBLOCK_QUIRKY_CIF = `data_blockA
_cell_length_a 8.868
_cell_length_b 12.126
_cell_length_c 8.452
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P n m a'
_symmetry_Int_Tables_number 62
loop_
_symmetry_equiv_pos_as_xyz
x,y,z
-x,-y,-z
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_thermal_displace_type
_atom_site_u_iso_or_equiv
Te1 Te+0 0.8512(4) 0.4868(5) 0.1604(5) 1.000 Uani ?
Ni1 Ni+0 0.5177(9) 0.1229(8) 0.9853(10) 1.000 Uani ?
loop_
_atom_site_aniso_label
_atom_site_aniso_U_11
_atom_site_aniso_U_22
_atom_site_aniso_U_33
_atom_site_aniso_U_12
_atom_site_aniso_U_13
_atom_site_aniso_U_23
Te1 0.0067(2) 0.0050(7) 0.0069(2) 0 0 0
Ni1 0.0076(4) 0.006(1) 0.0073(4) 0 0 0
data_blockB
_cell_length_a 9.999
_cell_length_b 9.999
_cell_length_c 9.999
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 1'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Zz1 Zz 0 0 0
`;

describe("parseCif — multi-block + quirky ADP fields (NiTe2O5 regression)", () => {
  const model = parseCif(MULTIBLOCK_QUIRKY_CIF);

  it("loads the first structural block without throwing on '?'", () => {
    expect(model.sites.length).toBe(2);
    expect(model.spaceGroup.hermannMauguin).toBe("P n m a");
  });

  it("takes the cell from the same block as the atoms (no cross-block merge)", () => {
    // blockA's a = 8.868, not blockB's 9.999.
    expect(model.cell.a).toBeCloseTo(8.868, 3);
  });

  it("recognises _atom_site_thermal_displace_type and keeps the anisotropic U tensor", () => {
    const te1 = model.sites.find((s) => s.label === "Te1")!;
    expect(te1.adp.kind).toBe("anisotropic");
    if (te1.adp.kind === "anisotropic") {
      expect(te1.adp.uAniso[0]).toBeCloseTo(0.0067, 4);
      expect(te1.adp.uAniso[2]).toBeCloseTo(0.0069, 4);
    }
    expect(model.sites.every((s) => s.adp.kind === "anisotropic")).toBe(true);
  });
});

describe("CIF 1.1 syntax: loops and text fields are read as tokens, not lines", () => {
  const CELL = `data_x
_cell_length_a 5
_cell_length_b 6
_cell_length_c 7
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
`;
  const ATOM_TAGS = `loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
`;

  it("keeps reading a loop past a blank line or a comment (atoms after it used to be dropped)", () => {
    const model = parseCif(`${CELL}_symmetry_space_group_name_H-M 'P 1'
${ATOM_TAGS}Fe1 Fe 0 0 0

# oxygen
O1 O 0.5 0.5 0.5   # mid-line comment
`);
    expect(model.sites.map((s) => [s.label, s.element, s.position])).toEqual([
      ["Fe1", "Fe", [0, 0, 0]],
      ["O1", "O", [0.5, 0.5, 0.5]],
    ]);
  });

  it("reads a row wrapped over two lines as one row", () => {
    const model = parseCif(`${CELL}_symmetry_space_group_name_H-M 'P 1'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_adp_type
_atom_site_U_iso_or_equiv
Fe1 Fe 0.1 0.2 0.3
    Uani 0.01
O1 O 0.5 0.5 0.5 Uiso 0.02
loop_
_atom_site_aniso_label
_atom_site_aniso_U_11
_atom_site_aniso_U_22
_atom_site_aniso_U_33
_atom_site_aniso_U_12
_atom_site_aniso_U_13
_atom_site_aniso_U_23
Fe1 0.011 0.012 0.013
    0.001 0.002 0.003
`);
    expect(model.sites).toHaveLength(2);
    const fe = model.sites[0]!;
    expect(fe.position).toEqual([0.1, 0.2, 0.3]);
    expect(fe.adp).toEqual({ kind: "anisotropic", uAniso: [0.011, 0.012, 0.013, 0.001, 0.002, 0.003] });
    expect(model.sites[1]!.adp).toEqual({ kind: "isotropic", bIso: EIGHT_PI_SQUARED * 0.02 });
  });

  it("reads every operation when several share a line (P -1 was read as P 1)", () => {
    const model = parseCif(`${CELL}_symmetry_space_group_name_H-M 'P -1'
loop_
_symmetry_equiv_pos_as_xyz
'x, y, z' '-x, -y, -z'
${ATOM_TAGS}Fe1 Fe 0.1 0.2 0.3
`);
    expect(model.spaceGroup.operations.map((o) => o.xyz)).toEqual(buildSpaceGroup("P -1").operations.map((o) => o.xyz));
  });

  it("treats a semicolon text field as one value, even when it holds tags, loop_ or data_", () => {
    const model = parseCif(`${CELL}_symmetry_space_group_name_H-M 'P 1'
_publ_section_comment
;
Compared with the earlier report:
_cell_length_a 9.99
loop_
_atom_site_label
data_old
;
${ATOM_TAGS}Fe1 Fe 0 0 0
`);
    expect(model.cell.a).toBe(5); // not 9.99 from the text
    expect(model.sites.map((s) => s.label)).toEqual(["Fe1"]);
  });

  it("reads a value on the line after its tag, and an unquoted multi-word symbol", () => {
    const nextLine = parseCif(`${CELL}_symmetry_space_group_name_H-M
'P -1'
${ATOM_TAGS}Fe1 Fe 0.1 0.2 0.3
`);
    expect(nextLine.spaceGroup.hermannMauguin).toBe("P -1");
    // Not valid CIF, but common: the words after the tag on its line are the value.
    const unquoted = parseCif(`${CELL}_symmetry_space_group_name_H-M P 1 21/c 1
${ATOM_TAGS}Fe1 Fe 0.1 0.2 0.3
`.replace("_cell_angle_beta 90", "_cell_angle_beta 100"));
    expect(unquoted.spaceGroup.hermannMauguin).toBe("P 1 21/c 1");
    expect(unquoted.spaceGroup.operations).toHaveLength(4);
  });

  it("still reads MAGNDATA rows that carry an untagged moment column (one row per line)", () => {
    const { structure, magnetic } = parseMagneticCif(`${CELL}_space_group_magn.name_BNS "P-1'"
loop_
_space_group_symop_magn_operation.id
_space_group_symop_magn_operation.xyz
1 x,y,z,+1 mx,my,mz
2 -x,-y,-z,-1 -mx,-my,-mz
${ATOM_TAGS}Mn1 Mn 0.1 0.2 0.3
loop_
_atom_site_moment.label
_atom_site_moment.crystalaxis_x
_atom_site_moment.crystalaxis_y
_atom_site_moment.crystalaxis_z
Mn1 1.5 0 0
`);
    expect(structure.spaceGroup.operations.map((o) => [o.xyz, o.timeReversal])).toEqual([
      ["x,y,z", 1],
      ["-x,-y,-z", -1],
    ]);
    expect(magnetic?.moments[0]?.components).toEqual([1.5, 0, 0]);
  });

  it("reads the older (Jana) magCIF spellings of the operation, centring and moment loops like the DDLm ones", () => {
    // Invented numbers. A doubled monoclinic cell whose listed operators put the
    // inversion at (¼,0,0) — not the origin its Hall symbol implies — with one
    // anti-centring, as Jana2006 writes a k = (½,0,0) structure.
    const mcif = (op: string, centring: string, moment: string): string => `data_jana
_cell_length_a 10.2
_cell_length_b 6.1
_cell_length_c 5.3
_cell_angle_alpha 90
_cell_angle_beta 95.5
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 1 2/n 1'
_symmetry_space_group_name_Hall '-P 2yac'
loop_
${op}id
${op}xyz
1 x,y,z,+1
2 -x,y,-z+1/2,+1
3 -x+1/2,-y,-z,+1
4 x+1/2,-y,z+1/2,+1
loop_
${centring}id
${centring}xyz
1 x,y,z,+1
2 x+1/2,y,z,-1
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
Fe1 Fe 0.25 0.6 0.25 1
O1 O 0.11 0.13 0.9 1
loop_
${moment}label
${moment}crystalaxis_x
${moment}crystalaxis_y
${moment}crystalaxis_z
Fe1 1.2(3) 0 0.8(2)
`;
    const jana = parseMagneticCif(mcif("_space_group_symop.magn_operation_", "_space_group_symop.magn_centering_", "_atom_site_moment_"));
    const ddlm = parseMagneticCif(mcif("_space_group_symop_magn_operation.", "_space_group_symop_magn_centering.", "_atom_site_moment."));
    const ops = (r: typeof jana) => r.structure.spaceGroup.operations.map((o) => `${o.xyz},${o.timeReversal}`).sort();
    expect(ops(jana)).toEqual(ops(ddlm));
    // The listed operators times the centrings, θ carried: 4 × 2.
    expect(ops(jana)).toHaveLength(8);
    expect(ops(jana)).toEqual(expect.arrayContaining(["-x+1/2,-y,-z,1", "-x,-y,-z,-1", "x+1/2,y,z,-1"]));
    expect(jana.magnetic?.moments).toEqual([{ siteLabel: "Fe1", frame: "crystallographic", components: [1.2, 0, 0.8] }]);
    expect(jana.magnetic?.operations).toHaveLength(8);
    // Every atom of the doubled cell, not the half the H-M symbol alone gives.
    const [fe, o] = jana.structure.sites;
    expect(siteMultiplicity(jana.structure.spaceGroup.operations, fe!.position)).toBe(4);
    expect(siteMultiplicity(jana.structure.spaceGroup.operations, o!.position)).toBe(8);
  });

  it("skips any whitespace between tokens, including a byte-order mark", () => {
    const model = parseCif(`\uFEFF${CELL}_symmetry_space_group_name_H-M\u00A0'P 1'\n${ATOM_TAGS}Fe1\fFe 0 0 0\n`);
    expect(model.sites.map((s) => [s.label, s.element])).toEqual([["Fe1", "Fe"]]);
  });

  it("rejects a loop whose values do not fill its rows instead of shifting columns", () => {
    const short = `${CELL}_symmetry_space_group_name_H-M 'P 1'
${ATOM_TAGS}Fe1 Fe 0 0 0
O1 O 0.5 0.5
`;
    expect(() => parseCif(short)).toThrow(/_atom_site_label .*9 values .*rows of 5 columns/);
    expect(() => parseCif(`${CELL}_publ_section_comment\n;\nnever closed\n`)).toThrow(/never closed/);
  });
});

describe("parseCifNumber null markers", () => {
  it("still throws on genuinely malformed numbers", () => {
    expect(() => parseCifNumber("abc")).toThrow();
  });
});

describe("atom types: charges kept, labels resolved by their letter case", () => {
  const atoms = (header: string, rows: string, extra = ""): string => `data_x${extra}
_cell_length_a 5
_cell_length_b 5
_cell_length_c 5
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 1'
loop_
${header}
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${rows}
`;

  it("keeps the charge of a type symbol as the oxidation state", () => {
    expect(parseTypeSymbol("Fe3+")).toEqual({ element: "Fe", oxidationState: 3 });
    expect(parseTypeSymbol("Fe+3")).toEqual({ element: "Fe", oxidationState: 3 });
    expect(parseTypeSymbol("O2-")).toEqual({ element: "O", oxidationState: -2 });
    expect(parseTypeSymbol("O-2")).toEqual({ element: "O", oxidationState: -2 });
    expect(parseTypeSymbol("Na+")).toEqual({ element: "Na", oxidationState: 1 });
    expect(parseTypeSymbol("Cl-")).toEqual({ element: "Cl", oxidationState: -1 });
    expect(parseTypeSymbol("Mn")).toEqual({ element: "Mn" });
    expect(parseTypeSymbol("FE")).toEqual({ element: "Fe" });
    expect(parseTypeSymbol("D")).toEqual({ element: "D" });
    // A fractional charge is no tabulated oxidation state.
    expect(parseTypeSymbol("Fe2.5+")).toEqual({ element: "Fe" });
    // Not an element: an error, not a guess ("Wat" used to become "Wa").
    expect(() => parseTypeSymbol("Wat")).toThrow(/not an element symbol/);
    expect(() => parseTypeSymbol("OH-")).toThrow(/not an element symbol/);
  });

  it("puts the oxidation state on the site, where it picks the magnetic ion", () => {
    const model = parseCif(atoms("_atom_site_label\n_atom_site_type_symbol", "Fe1 Fe3+ 0 0 0\nO1 O2- 0.5 0.5 0.5\nMn1 Mn 0.25 0.25 0.25"));
    expect(model.sites.map((x) => [x.element, x.oxidationState])).toEqual([["Fe", 3], ["O", -2], ["Mn", undefined]]);
    expect(siteIonId(model.sites[0]!)).toBe("Fe3"); // was "Fe2": the 3+ was stripped
  });

  it("reads labels in capitals as two-letter elements when there is no type symbol", () => {
    // No label uses lower case, so case says nothing: FE1 is Fe (it was F), CA1 Ca.
    const model = parseCif(atoms("_atom_site_label", "FE1 0 0 0\nCA1 0.5 0 0\nC12 0 0.5 0\nOW1 0 0 0.5\nMN2 0.5 0.5 0\nD1 0.5 0 0.5"));
    expect(model.sites.map((x) => x.element)).toEqual(["Fe", "Ca", "C", "O", "Mn", "D"]);
  });

  it("reads a proper-case label as written: a second capital is not part of the symbol", () => {
    const model = parseCif(atoms("_atom_site_label", "Fe1 0 0 0\nCa2 0.5 0 0\nCx1 0 0.5 0\nOw1 0 0 0.5\nOW2 0.5 0.5 0\nMN3 0.5 0 0.5"));
    expect(model.sites.map((x) => x.element)).toEqual(["Fe", "Ca", "C", "O", "O", "Mn"]);
    // HO1 beside Fe1 may be hydroxyl H or Ho: an error, not holmium.
    expect(() => parseCif(atoms("_atom_site_label", "Fe1 0 0 0\nO1 0.5 0 0\nHO1 0 0.5 0"))).toThrow(
      /label "HO1" could be Ho or H.*_atom_site_type_symbol/,
    );
  });

  it("lets _chemical_formula_sum decide between the two readings of a label", () => {
    const formula = (f: string): string => `\n_chemical_formula_sum '${f}'`;
    const organic = parseCif(atoms("_atom_site_label", "C1 0 0 0\nO1 0.5 0 0\nHO1 0 0.5 0\nCO2 0 0 0.5", formula("C2 H O2")));
    expect(organic.sites.map((x) => x.element)).toEqual(["C", "O", "H", "C"]);
    const perovskite = parseCif(atoms("_atom_site_label", "CA1 0 0 0\nTI1 0.5 0.5 0.5\nO1 0.5 0.5 0", formula("Ca O3 Ti")));
    expect(perovskite.sites.map((x) => x.element)).toEqual(["Ca", "Ti", "O"]);
  });

  it("reads an isotope from a mass number in the type symbol, so Pu, Cm and Am sites can be computed", () => {
    expect(parseTypeSymbol("239Pu")).toEqual({ element: "Pu", isotope: 239 });
    expect(parseTypeSymbol("2H")).toEqual({ element: "H", isotope: 2 });
    expect(parseTypeSymbol("57Fe3+")).toEqual({ element: "Fe", isotope: 57, oxidationState: 3 });
    const neutron = { kind: "neutron", wavelength: 1.5 } as const;
    const model = parseCif(atoms("_atom_site_label\n_atom_site_type_symbol", "Pu1 239Pu 0 0 0\nO1 O2- 0.25 0.25 0.25"));
    expect(model.sites.map((x) => [x.element, x.isotope])).toEqual([["Pu", 239], ["O", undefined]]);
    // ²³⁹Pu b = 7.7 fm; O at (¼,¼,¼) contributes 5.803·i for (100).
    const f = nuclearStructureFactor(model, neutron, 1, 0, 0);
    expect(f.re).toBeCloseTo(7.7, 10);
    expect(f.im).toBeCloseTo(5.803, 10);
    // Without an isotope the error says how to give one.
    const natural = parseCif(atoms("_atom_site_label\n_atom_site_type_symbol", "Pu1 Pu 0 0 0"));
    expect(() => nuclearStructureFactor(natural, neutron, 1, 0, 0)).toThrow(/type symbol "238Pu".*238, 239, 240, 242/);
  });

  it("falls back to the label when the type symbol is the CIF null '?'", () => {
    const model = parseCif(atoms("_atom_site_label\n_atom_site_type_symbol", "SR1 ? 0 0 0"));
    expect(model.sites[0]!.element).toBe("Sr");
  });
});

describe("the phase name", () => {
  const body = (head: string): string => `${head}
_cell_length_a 4.0
_cell_length_b 4.0
_cell_length_c 4.0
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P m -3 m'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Ni1 Ni 0 0 0
`;
  it.each([
    ["'Mn3Ga", "Mn3Ga"],
    [`"'Mn3Ga'"`, "Mn3Ga"],
    [`"James'"`, "James'"],
  ])("reads the phase name %s as %s", (raw, name) => {
    expect(parseCif(body(`data_x\n_pd_phase_name ${raw}`)).name).toBe(name);
  });

  it("falls back from the phase name to the common name, the formula, then the data block", () => {
    expect(parseCif(body("data_x\n_pd_phase_name 'Nickel'\n_chemical_formula_sum 'Ni'")).name).toBe("Nickel");
    expect(parseCif(body("data_x\n_chemical_name_common nickel")).name).toBe("nickel");
    expect(parseCif(body("data_x\n_chemical_formula_sum 'Mn3 Ga'")).name).toBe("Mn3Ga");
    expect(parseCif(body("data_Mn3Ga_30K_nuclear")).name).toBe("Mn3Ga 30K nuclear");
    // A placeholder block name or "?" gives the generic name.
    expect(parseCif(body("data_global\n_chemical_formula_sum ?")).name).toBe("structure");
  });
});

describe("disorders a CIF groups without naming their assemblies", () => {
  it("reads each run of disordered rows as an assembly of its own", () => {
    const cif = ["data_d", "_cell_length_a 7", "_cell_length_b 8", "_cell_length_c 9", "_cell_angle_alpha 90", "_cell_angle_beta 90", "_cell_angle_gamma 90",
      "_symmetry_space_group_name_H-M 'P 1'", "loop_", "_atom_site_label", "_atom_site_type_symbol", "_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z", "_atom_site_occupancy", "_atom_site_disorder_group",
      "Fe1 Fe 0 0 0 1 .", "C1 C 0.2 0.1 0.1 0.7 1", "C1B C 0.21 0.1 0.1 0.3 2", "O1 O 0.3 0.3 0.3 1 .", "C5 C 0.5 0.5 0.5 0.5 1", "C5B C 0.51 0.5 0.5 0.5 2"].join("\n");
    const sites = new Map(parseCif(cif, "d").sites.map((s) => [s.label, s]));
    expect(sites.get("C1")!.disorder).toEqual({ assembly: "A", group: 1 });
    expect(sites.get("C1B")!.disorder).toEqual({ assembly: "A", group: 2 });
    expect(sites.get("C5")!.disorder).toEqual({ assembly: "B", group: 1 });
    expect(sites.get("Fe1")!.disorder).toBeUndefined();
  });
});

describe("missing cross terms on a special position", () => {
  const hexagonal = (group: string, atoms: string) => `data_x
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
${atoms}
loop_
_atom_site_aniso_label
`;
  const columns = (unit: string, ...ij: string[]) => ij.map((x) => `_atom_site_aniso_${unit}_${x}\n`).join("");
  const read = (text: string) => { const { structure, numberNote } = parseCifWithSnaps(text); return { structure, numberNote, u: structure.sites.map((s) => (s.adp.kind === "anisotropic" ? s.adp.uAniso : null)) }; };

  it("reads U12 as half of U22 on a sixfold axis, so equal reflections stay equal", () => {
    const { structure, numberNote, u } = read(`${hexagonal("P 6/m m m", "Fe1 Fe 0 0 0")}${columns("U", "11", "22", "33")}Fe1 0.03 0.03 0.03\n`);
    expect(u).toEqual([[0.03, 0.03, 0.03, 0.015, 0, 0]]);
    expect(numberNote).toBe("Read Fe1 U_13, U_23 as 0. Fe1 U_12 is missing: read as 0.015, as the site's symmetry asks.");
    // A sphere of U = 0.03 Å²: 9.45² exp(−4π² × 0.03/d²), 1/d² = 9 × 4/(3 × 16).
    for (const [h, k] of [[3, 0], [0, 3], [3, -3]] as const) expect(nuclearStructureFactorSquared(structure, neutron, h, k, 0)).toBeCloseTo(9.45 ** 2 * Math.exp(-4 * Math.PI ** 2 * 0.03 * 0.75), 10);
  });

  it("says B12 and beta12 in the file's own unit", () => {
    const at = (unit: string, row: string) => read(`${hexagonal("P 6/m m m", "Fe1 Fe 0 0 0")}${columns(unit, "11", "22", "33")}Fe1 ${row}\n`);
    const b = at("B", "2 2 2");
    expect(b.u[0]![3]).toBeCloseTo(1 / EIGHT_PI_SQUARED, 14);
    expect(b.numberNote).toContain("Fe1 B_12 is missing: read as 1, as the site's symmetry asks.");
    const beta = at("beta", "0.02 0.02 0.01");
    expect(beta.u[0]![3]).toBeCloseTo(beta.u[0]![0]! / 2, 14);
    expect(beta.numberNote).toContain("Fe1 beta_12 is missing: read as 0.01, as the site's symmetry asks.");
  });

  it("uses the site symmetry of each atom, after a rounded position is placed", () => {
    // P -3 m 1: the threefold axis at 1/3 2/3; x 0 0 on a twofold axis (U12 = U22/2, U13 = U23/2); a general position.
    const { u, numberNote } = read(`${hexagonal("P -3 m 1", "A1 Fe 0.3333 0.6667 0.2\nA2 Fe 0.2 0 0\nA3 Fe 0.1 0.3 0.15")}${columns("U", "11", "22", "33", "12", "13", "23")}A1 0.02 0.02 0.03 ? ? ?\nA2 0.02 0.03 0.04 ? ? 0.004\nA3 0.02 0.03 0.04 ? 0.001 ?\n`);
    expect(u[0]).toEqual([0.02, 0.02, 0.03, 0.01, 0, 0]);
    expect(u[1]!.map((v) => Number(v.toFixed(12)))).toEqual([0.02, 0.03, 0.04, 0.015, 0.002, 0.004]);
    expect(u[2]).toEqual([0.02, 0.03, 0.04, 0, 0.001, 0]);
    expect(numberNote).toBe("Read A1 U_13, U_23 as 0, A3 U_12, U_23 as 0. A1 U_12 is missing: read as 0.01; A2 U_12, U_13 are missing: read as 0.015, 0.002, as the site's symmetry asks.");
  });

  it("does the same in a magnetic CIF", () => {
    const text = `${hexagonal("P 6/m m m", "Fe1 Fe 0 0 0")}${columns("U", "11", "22", "33")}Fe1 0.03 0.03 0.03
loop_
_space_group_symop_magn_operation.id
_space_group_symop_magn_operation.xyz
1 x,y,z,+1
2 -y,x-y,z,+1
3 -x+y,-x,z,+1
`;
    const { structure, numberNote } = parseMagneticCif(text);
    expect(structure.sites[0]!.adp).toEqual({ kind: "anisotropic", uAniso: [0.03, 0.03, 0.03, 0.015, 0, 0] });
    expect(numberNote).toContain("Fe1 U_12 is missing: read as 0.015");
  });
});
