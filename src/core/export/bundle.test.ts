import { describe, it, expect } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { PowderPattern, SingleCrystalDataset } from "@/core/diffraction/types";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { parseSymmetryOperation } from "@/core/crystal/symmetry";
import { powderDataXye, singleCrystalHkl, singleCrystalInt } from "@/core/export/data";
import { fullprofBundle, gsas2Bundle, refinementBundle } from "@/core/export/bundle";
import { zipStore } from "@/core/export/zip";
import { GSAS2_NO_SIZE } from "@/core/export/gsas2";
import { readInstprmFile } from "@/core/diffraction/gsasInstprm";
import { emptyPage, withInstrumentConstants, withInstrumentFile, withPattern, withStructure } from "@/app/powderPage";
import { powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { export_bundle } from "@/mcp/tools";

const structure: StructureModel = {
  id: "t", name: "MnO",
  cell: { a: 4.445, b: 4.445, c: 4.445, alpha: 90, beta: 90, gamma: 90 },
  spaceGroup: { hermannMauguin: "F m -3 m", operations: [parseSymmetryOperation("x,y,z")] },
  sites: [{ label: "Mn1", element: "Mn", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.5 } }],
};
const powder: PowderPattern = {
  id: "p", name: "MnO", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: 1.5 },
  points: [{ x: 10, yObs: 100 }, { x: 10.05, yObs: 120, sigma: 11 }, { x: 10.1, yObs: 90 }],
};
const tofPowder: PowderPattern = {
  id: "p", name: "MnO", xUnit: "tof", radiation: { kind: "neutron-tof" },
  points: [{ x: 14300, yObs: 100 }, { x: 20000, yObs: 120, sigma: 11 }, { x: 30000, yObs: 90 }],
};
const single: SingleCrystalDataset = {
  id: "s", name: "MnO", radiation: { kind: "neutron", wavelength: 1.0 },
  reflections: [{ h: 1, k: 1, l: 1, iObs: 250.5, sigma: 5.1 }, { h: 2, k: 0, l: 0, iObs: 88.2, sigma: 3.0 }],
};
const names = (e: { name: string }[]) => e.map((x) => x.name);

describe("data writers", () => {
  it("powder XYE has three columns per point", () => {
    const rows = powderDataXye(powder).trim().split("\n");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.split(/\s+/)).toHaveLength(3);
    expect(rows[1]).toBe("10.05 120 11"); // supplied sigma preserved
  });

  it("HKLF4 is fixed-width and 000-terminated", () => {
    const hkl = singleCrystalHkl(single).trimEnd().split("\n");
    expect(hkl[0]).toBe("   1   1   1  250.50    5.10");
    expect(hkl[hkl.length - 1]).toBe("   0   0   0    0.00    0.00");
  });

  it("FullProf .int carries the Crystal header + wavelength", () => {
    const int = singleCrystalInt(single).split("\n");
    expect(int[0]).toBe("Crystal");
    expect(int[1]).toBe("(3i4,2f10.3,i4)"); // float columns sized to the data, cod column
    expect(int[2]).toBe("1.0000 0 0");
  });
});

describe("fullprofBundle", () => {
  it("powder → .pcr + .dat + README", () => {
    expect(names(fullprofBundle(structure, powder))).toEqual(["MnO.pcr", "MnO.dat", "README.txt"]);
  });
  it("single crystal → .pcr + .int + README", () => {
    expect(names(fullprofBundle(structure, single))).toEqual(["MnO.pcr", "MnO.int", "README.txt"]);
  });
});

describe("gsas2Bundle", () => {
  it("writes the edited X-ray constants before and after reopening, on the page and through MCP", () => {
    const text = "Type:PXC\nBank:7\nLam1:1.54\nLam2:1.55\nPolariz.:0.7\nI(L2)/I(L1):0.5\nAzimuth:35\nSource:Cu\n";
    const loaded = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), powder), "tube.instprm", text);
    const unedited = gsas2Bundle(structure, loaded.page.session.pattern, { instrument: loaded.page.instrument, rawInstrument: { name: "tube.instprm", text } });
    expect(names(unedited)).not.toContain("MnO.instprm"); // the file as it came
    const page = withInstrumentConstants(loaded.page, { polarization: 0.99, kAlpha2Ratio: 0.1 });
    const saved = powderWorkspaceFrom(page.session, page.result, page.instrument, page.instrumentLoaded, {
      fitRange: null, displayUnit: null, manualPeakD: [],
    });
    const reopened = sessionFromPowderWorkspace(JSON.parse(JSON.stringify(saved)), [structure]);
    for (const { session, instrument, instrumentLoaded } of [page, reopened]) {
      const constants = { polarization: 0.99, kAlpha2: { wavelength: 1.55, ratio: 0.1 } };
      expect(instrumentLoaded).toBe(true);
      expect(instrument).toMatchObject(constants);
      expect(session.pattern.radiation).toMatchObject(constants);
      const opts = { instrument, rawInstrument: session.rawInstrument!, bindings: session.powderBindings };
      const entries = refinementBundle("gsas2", structure, session.pattern, { ...opts, params: session.powderParams });
      const out = entries.find((e) => e.name === "MnO.instprm")!.data as string;
      expect(out).toBe("Type:PXC\nBank:7\nLam1:1.54\nLam2:1.55\nPolariz.:0.99\nI(L2)/I(L1):0.1\nAzimuth:35\nSource:Cu\n");
      expect(readInstprmFile(out).banks[0]!.parameters).toMatchObject(constants);
      expect(entries.find((e) => e.name === "tube.instprm")!.data).toBe(text);
      expect(entries.find((e) => e.name === "README.txt")!.data).toContain("any edited X-ray constants written in where the file has them");
      const { instrument: _, ...rest } = opts;
      // An MCP client may leave the instrument out, or send the file's: the pattern's constants are the fit's.
      for (const sent of [{ instrument }, {}, { instrument: loaded.page.instrument }]) {
        const mcp = export_bundle({ ...rest, ...sent, target: "gsas2", structure, pattern: session.pattern, parameters: session.powderParams });
        expect(mcp.files.find((e) => e.name === "MnO.instprm")!.text).toBe(out);
      }
    }
  });

  it.each([
    ["Type:PXC\nLam:1.54\nZ:3\n", "Type:PXC\nLam:1.54\nZ:3\n"],
    ["Type:PXC\nLam:1.54\nPolariz.:0.7\n", "Type:PXC\nLam:1.54\nPolariz.:0.99\n"],
    ["Type:PNC\nLam:1.54\nAzimuth:20\n", "Type:PNC\nLam:1.54\nAzimuth:20\n"],
    ["#Bank 1: tube\nType:PXC\nLam:1.54\nPolariz.:0.7\nZero:0\n", "#GSAS-II instrument parameter file; do not add/delete items!\nType:PXC\nLam:1.54\nPolariz.:0.99\nZero:1\n"],
  ])("only updates constants present on the instrument and in the file (%s)", (text, expected) => {
    const { page } = withInstrumentFile(withPattern(withStructure(emptyPage(), structure), powder), "one.instprm", text);
    const { instrument, session } = withInstrumentConstants(page, { polarization: 0.99, kAlpha2Ratio: 0.1 });
    const entries = gsas2Bundle(structure, session.pattern, {
      instrument, rawInstrument: session.rawInstrument!, profile: { zero: 1 },
    });
    expect(entries.find((e) => e.name === "MnO.instprm")!.data).toBe(expected);
  });

  it.each([
    ["equal difC", 8000, true],
    ["no recorded number", 6000, false],
  ] as const)("writes the session bank after an unread bank (%s)", (_, first, recorded) => {
    const text = [
      "#Bank 1 of 2", "#Bank 2 of 2", "#Bank 1: first", "Type:PNT", "Bank:1", "difC:" + first, "2-theta:40",
      "#Bank 8: unread", "Type:PNT", "difC:8000", "Zero:bad",
      "#Bank 2: selected", "# keep; Zero:99", "Type:PNT;Bank:2", "difC:8000;Zero:3",
      "2-theta:75", "fltPath:32", "Azimuth:12", "Z:4", "",
    ].join("\n");
    const { page } = withInstrumentFile(emptyPage(), "banks.instprm", text, { bank: 2 });
    expect(page.session.rawInstrument?.bank).toBe(2);
    const rawInstrument = recorded ? page.session.rawInstrument! : { name: "banks.instprm", text };
    const entries = gsas2Bundle(structure, tofPowder, { instrument: page.instrument, rawInstrument, profile: { zero: 5 } });
    const out = entries.find((e) => e.name === "MnO.instprm")!.data as string;
    expect(out.split("\n")).toEqual([
      "#GSAS-II instrument parameter file; do not add/delete items!", "# keep; Zero:99",
      "Type:PNT", "Bank:2", "difC:8000", "Zero:5", "2-theta:75", "fltPath:32", "Azimuth:12", "Z:4", "",
    ]);
    expect(readInstprmFile(out).banks).toMatchObject([{
      bank: 2, parameters: { difC: 8000, zero: 5, gamZ: 4 }, extras: { twoTheta: 75, flightPath: 32, azimuth: 12 },
    }]);
    expect(entries.find((e) => e.name === "README.txt")!.data).toContain("bank 2 of your original");
    expect(entries.find((e) => e.name === "banks.instprm")!.data).toBe(text);
    // The recorded bank cannot be read: the instrument in use is written, never another bank's lines.
    const unread = gsas2Bundle(structure, tofPowder, { instrument: page.instrument, rawInstrument: { name: "banks.instprm", text, bank: 8 }, profile: { zero: 5 } });
    expect(unread.find((e) => e.name === "MnO.instprm")!.data).toMatch(/difC:8000\n[^]*Zero:5\n/);
    expect(unread.find((e) => e.name === "README.txt")!.data).not.toContain("of your original");
  });

  it.each([
    ["beam.irf", "made up\nNPROF 9\nD2TOF 8100 0 0\nGAMMA 10 9 11\nEND\n"],
    ["beam.instprm", "Type:PNT\ndifC:8100\nX:9\nY:10\nZ:11\n"],
  ])("keeps the widths read from %s without fit rows in MCP and without a profile", (name, text) => {
    const { instrument } = withInstrumentFile(emptyPage(), name, text).page;
    const widths = { gamX: 9, gamY: 10, gamZ: 11 };
    expect(instrument).toMatchObject(widths);
    const mcp = export_bundle({ target: "gsas2", structure, pattern: tofPowder, instrument, parameters: [], bindings: [] });
    const out = mcp.files.find((e) => e.name === "MnO.instprm")!.text;
    expect(out.split("\n").filter((line) => /^[XYZ]:/.test(line))).toEqual(["X:9", "Y:10", "Z:11"]);
    expect(readInstprmFile(out).banks[0]!.parameters).toMatchObject(widths);
    const entries = gsas2Bundle(structure, tofPowder, { instrument });
    expect(entries.find((e) => e.name === "MnO.instprm")!.data).toBe(out);
  });

  it("powder → cif + xye + instprm + build_gpx.py + README", () => {
    const e = gsas2Bundle(structure, powder);
    expect(names(e)).toEqual(["MnO.cif", "MnO.xye", "MnO.instprm", "build_gpx.py", "README.txt"]);
    const script = e.find((x) => x.name === "build_gpx.py")!.data as string;
    expect(script).toContain("gpx.add_powder_histogram('MnO.xye', 'MnO.instprm', phases=[phase])");
    expect(e.find((x) => x.name === "MnO.instprm")!.data).toContain("Type:PNC"); // CW neutron
  });

  it("single crystal → cif + hkl + build_gpx.py + README (no instprm)", () => {
    const e = gsas2Bundle(structure, single);
    expect(names(e)).toEqual(["MnO.cif", "MnO.hkl", "build_gpx.py", "README.txt"]);
    expect((e.find((x) => x.name === "build_gpx.py")!.data as string)).toContain("add_single_histogram('MnO.hkl'");
  });

  it("the assembled bundle zips into a valid archive", () => {
    const zip = zipStore(gsas2Bundle(structure, powder, { name: "My Sample" }));
    expect(new DataView(zip.buffer).getUint32(0, true)).toBe(0x04034b50); // valid zip
    // Name sanitized (space → underscore).
    expect(new TextDecoder().decode(zip)).toContain("My_Sample.cif");
  });
});

describe("verbatim original files", () => {
  const rawInstprm = { name: "powgen.instprm", text: "#GSAS-II instrument parameter file\nType:PNT\ndifC:22585.8\n" };
  const rawData = { name: "PG3_600K.dat", text: "XYDATA\n# Mantid\n3389.2 48.5 2.9\n" };

  it("GSAS-II uses the user's .instprm verbatim instead of regenerating it", () => {
    const e = gsas2Bundle(structure, powder, { rawInstrument: rawInstprm, rawData });
    expect(names(e)).toContain("powgen.instprm");
    expect(names(e)).not.toContain("MnO.instprm"); // not regenerated
    expect(e.find((x) => x.name === "powgen.instprm")!.data).toBe(rawInstprm.text); // byte-for-byte
    // build_gpx.py points at the verbatim instrument, and the original data ships too.
    expect((e.find((x) => x.name === "build_gpx.py")!.data as string)).toContain("'powgen.instprm'");
    expect(names(e)).toContain("PG3_600K.dat");
    expect(e.find((x) => x.name === "PG3_600K.dat")!.data).toBe(rawData.text);
  });

  it("a non-.instprm instrument file is shipped verbatim but not adopted as the instprm", () => {
    const irf = { name: "d1b.irf", text: "! FullProf resolution\nD2TOF ...\n" };
    const e = gsas2Bundle(structure, powder, { rawInstrument: irf });
    expect(names(e)).toContain("MnO.instprm"); // still generated
    expect(names(e)).toContain("d1b.irf"); // original shipped for reference
  });

  it("FullProf ships the verbatim originals alongside the generated .pcr + .dat", () => {
    const e = fullprofBundle(structure, powder, { rawInstrument: rawInstprm, rawData });
    expect(names(e)).toEqual(expect.arrayContaining(["MnO.pcr", "MnO.dat", "powgen.instprm", "PG3_600K.dat", "README.txt"]));
    expect(e.find((x) => x.name === "PG3_600K.dat")!.data).toBe(rawData.text);
  });

  it("a raw file colliding with a generated name is renamed, not clobbered", () => {
    const collide = { name: "MnO.dat", text: "verbatim original\n" };
    const e = fullprofBundle(structure, powder, { rawData: collide });
    const dat = e.filter((x) => x.name.endsWith(".dat"));
    expect(dat.map((x) => x.name)).toEqual(["MnO.dat", "original_MnO.dat"]);
    // Generated MnO.dat is the portable XYE, the verbatim keeps its content.
    expect(e.find((x) => x.name === "original_MnO.dat")!.data).toBe(collide.text);
  });
});

describe("FullProf TOF peak-shape carries the refined profile", () => {
  const instrument = { kind: "tof", difC: 22585.8 } as const;
  const param = (id: string, value: number): RefinementParameter =>
    ({ id, label: id, kind: "tofProfile", value, initialValue: value, fixed: false });

  it("writes the refined tof_* coefficients into the .pcr Sig/alph/beta rows", () => {
    const params: RefinementParameter[] = [
      param("tof_sig0", 8.0), param("tof_sig1", 512.3), param("tof_alpha1", 1.9), param("tof_beta0", 0.028),
    ];
    const e = fullprofBundle(structure, tofPowder, { instrument, params });
    const pcr = (e.find((x) => x.name === "MnO.pcr")!.data as string).split("\n");
    const sig = pcr[pcr.findIndex((l) => l.includes("sigma^2 = Sig-2")) + 1]!.trim().split(/\s+/).map(Number);
    expect(sig[1]).toBeCloseTo(512.3, 3); // Sig-1 = refined value, not a seed
    expect(sig[2]).toBeCloseTo(8.0, 3); // Sig-0
    const bb = pcr[pcr.findIndex((l) => l.includes("alpha = alph0 + alph1/d")) + 1]!.trim().split(/\s+/).map(Number);
    expect(bb[3]).toBeCloseTo(0.028, 4); // beta0
    expect(bb[4]).toBeCloseTo(1.9, 4); // alph1
  });

  it("folds a refined isotropic TOF Mustrain into Sig-1", () => {
    // ε = 3000 µstrain → σ_T² adds (difC·ε)²·d² = (22585.8·3e-3)² to Sig-1.
    const params: RefinementParameter[] = [
      { id: "mustrainIso", label: "mustrain", kind: "mustrainIso", value: 3000, initialValue: 0, fixed: false },
    ];
    const e = fullprofBundle(structure, tofPowder, { instrument, params });
    const pcr = (e.find((x) => x.name === "MnO.pcr")!.data as string).split("\n");
    const sig = pcr[pcr.findIndex((l) => l.includes("sigma^2 = Sig-2")) + 1]!.trim().split(/\s+/).map(Number);
    expect(sig[1]).toBeCloseTo((22585.8 * 3000e-6) ** 2, 1);
  });
});

describe("refinementBundle", () => {
  it("spans the pattern with background anchors", () => {
    const phase: StructureModel = {
      id: "a", name: "A", cell: { a: 4, b: 5, c: 6, alpha: 90, beta: 90, gamma: 90 },
      spaceGroup: { hermannMauguin: "P 1", operations: [parseSymmetryOperation("x,y,z")] },
      sites: [{ label: "Si1", element: "Si", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 1 } }],
    };
    const pattern = { ...powder, points: [10, 20, 30, 40].map((x) => ({ x, yObs: 90 })) };
    const heights: RefinementParameter[] = [7, 13, 9].map((value, i) => ({
      id: `b${i}`, label: `B${i}`, kind: "background", value, initialValue: 0, fixed: false,
    }));
    // docs/reports/2026-10-24-powgen-background.md. Midpoints (10 + 40)/2 = 25 and √(10·40) = 20.
    for (const [backgroundType, mid] of [["linInterpolate", 25], ["logInterpolate", 20]] as const) {
      const files = refinementBundle("fullprof", phase, pattern, {
        backgroundType, params: heights,
        bindings: heights.map(({ id, kind }, i) => ({ parameterId: id, kind, targetId: pattern.id, targetKey: String(i) })),
      });
      const pcr = files.find((f) => f.name.endsWith(".pcr"))!.data as string;
      const block = pcr.split(/Background\s+for Pattern.*\n/)[1]!.split("!")[0]!;
      // Position, height and refinement code (all codes zero per the bundle README).
      expect(block.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number)), backgroundType)
        .toEqual([[10, 7, 0], [mid, 13, 0], [40, 9, 0]]);
    }
  });

  // The loaded model says a = 4.445 Å, B = 0.5; the fit moved them. The bundlers
  // write whatever the structure holds, so the refined values must be applied
  // first — exporting the as-loaded structure (the old app behavior) shipped the
  // starting model with the refined esds attached.
  const params: RefinementParameter[] = [
    { id: "cell_a", label: "a", kind: "cellLength", value: 4.4512, initialValue: 4.445, fixed: false, esd: 0.0003 },
    { id: "B_Mn1", label: "B", kind: "bIso", value: 0.83, initialValue: 0.5, fixed: false, esd: 0.02 },
    { id: "other_a", label: "a", kind: "cellLength", value: 9.9, initialValue: 9.0, fixed: false },
  ];
  const bindings: ParameterBinding[] = [
    ...(["a", "b", "c"] as const).map((k) => ({ parameterId: "cell_a", kind: "cellLength" as const, targetId: "t", targetKey: k })),
    { parameterId: "B_Mn1", kind: "bIso", targetId: "t", targetKey: "Mn1" },
    // A second phase's cell, bound by the same key: must never reach this phase.
    ...(["a", "b", "c"] as const).map((k) => ({ parameterId: "other_a", kind: "cellLength" as const, targetId: "other", targetKey: k })),
  ];

  it("writes the refined structure, with esds, in both programs' files", () => {
    const opts = { params, bindings, otherPhaseIds: ["other"] };
    const pcr = refinementBundle("fullprof", structure, powder, opts).find((x) => x.name === "MnO.pcr")!.data as string;
    expect(pcr).toMatch(/4\.4512/);
    expect(pcr).not.toMatch(/4\.4450/);
    const cif = refinementBundle("gsas2", structure, powder, opts).find((x) => x.name === "MnO.cif")!.data as string;
    expect(cif).toMatch(/_cell_length_a\s+4\.4512\(3\)/);
    expect(cif).toMatch(/Mn1 Mn .* Uiso 0\.0105\(3\)/); // B = 0.83 Å² as U = B/8π²
    expect(cif).not.toMatch(/9\.9/);
  });
});

describe("GSAS-II bundle: constant-wavelength sample terms are written off", () => {
  // MATERIA's CW Lorentzian width is X/cosθ + Y·tanθ alone, so the refined X, Y hold the fit's whole width.
  // GSAS-II adds each phase's Size and Mustrain (a new phase: 1 µm and 1000), so every CW bundle sets them
  // to none. Checked against GSAS-II itself: with these lines its per-reflection widths are the fit's.
  const file = (e: { name: string; data: string | Uint8Array }[], name: string): string => e.find((x) => x.name === name)!.data as string;
  const second: StructureModel = { ...structure, id: "u", name: "NiO", cell: { ...structure.cell, a: 4.177, b: 4.177, c: 4.177 } };
  const third: StructureModel = { ...structure, id: "v", name: "CoO", cell: { ...structure.cell, a: 4.26, b: 4.26, c: 4.26 } };
  const xy: RefinementParameter[] = [
    { id: "profX", label: "X", kind: "profileX", value: 3.5, initialValue: 1, fixed: false },
    { id: "profY", label: "Y", kind: "profileY", value: 7.25, initialValue: 0, fixed: false },
  ];
  const xyBindings: ParameterBinding[] = [
    { parameterId: "profX", kind: "profileX", targetId: "p" },
    { parameterId: "profY", kind: "profileY", targetId: "p" },
  ];
  const cwInstprm = { name: "hb2a.instprm", text: "#GSAS-II instrument parameter file\nType:PNC\nBank:1.0\nLam:1.5\nZero:0.0\nU:100.0\nV:-50.0\nW:200.0\nX:1.5\nY:2.5\nZ:0.0\nSH/L:0.002\nAzimuth:0.0\n" };
  const xray: PowderPattern = { ...powder, radiation: { kind: "xray", wavelength: 1.5406 } };
  const block = (phaseVars: string): string => [
    "",
    "# In MATERIA's constant-wavelength fit the Lorentzian X and Y hold the instrument's width and the sample's",
    "# isotropic size and microstrain together, and they are in the .instprm. GSAS-II adds each phase's Size",
    "# and Mustrain to X and Y (a new phase starts at Size 1 um and Mustrain 1000), so both are set to none",
    "# here: Mustrain 0, and a Size of 1e6 um, whose width 1.8*lambda/(pi*Size*cos(theta)) is",
    "# 5.7e-9*lambda/cos(theta) degrees (lambda in A).",
    `for _phase in (${phaseVars},):`,
    "    _hap = _phase.data['Histograms'][hist.name]",
    "    _hap['Mustrain'][0] = 'isotropic'",
    "    _hap['Mustrain'][1][0] = _hap['Mustrain'][1][1] = 0",
    "    _hap['Mustrain'][1][2] = 1",
    "    _hap['Size'][0] = 'isotropic'",
    `    _hap['Size'][1][0] = _hap['Size'][1][1] = ${GSAS2_NO_SIZE}`,
    "    _hap['Size'][1][2] = 1.0",
    "",
  ].join("\n");

  const cwBundles: readonly [string, () => ReturnType<typeof gsas2Bundle>, string][] = [
    ["no profile rows at all", () => gsas2Bundle(structure, powder), "phase"],
    ["X-ray, no profile rows", () => gsas2Bundle(structure, xray), "phase"],
    ["a refinement without X, Y rows", () => refinementBundle("gsas2", structure, powder, { params: [], bindings: [] }), "phase"],
    ["refined X and Y", () => refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings }), "phase"],
    ["the user's .instprm, patched", () => refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings, rawInstrument: cwInstprm }), "phase"],
    ["the user's .instprm, verbatim", () => gsas2Bundle(structure, powder, { rawInstrument: cwInstprm }), "phase"],
    ["two phases", () => refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings, phases: [second] }), "phase, phase2"],
    ["three phases", () => refinementBundle("gsas2", structure, powder, { params: [], bindings: [], phases: [second, third] }), "phase, phase2, phase3"],
  ];
  describe("SH/L in the .instprm: the fit's own S/L + H/L, with no floor", () => {
    const asym = (sl: number, hl: number): { params: RefinementParameter[]; bindings: ParameterBinding[] } => ({
      params: [...xy,
        { id: "asymSL", label: "S/L", kind: "asymSL", value: sl, initialValue: sl, fixed: true },
        { id: "asymHL", label: "H/L", kind: "asymHL", value: hl, initialValue: hl, fixed: true }],
      bindings: [...xyBindings, { parameterId: "asymSL", kind: "asymSL", targetId: "p" }, { parameterId: "asymHL", kind: "asymHL", targetId: "p" }],
    });
    /** SH/L in the bundle's own .instprm (not the user's original, which ships beside a patched one). */
    const shl = (e: ReturnType<typeof gsas2Bundle>): string | undefined =>
      /^SH\/L:(.*)$/m.exec(e.find((x) => x.name.endsWith(".instprm") && x.name !== "hb2a.instprm" && !x.name.startsWith("original_"))!.data as string)?.[1];
    const FLOOR = "GSAS-II calculates the pattern with max(SH/L, 0.002)";

    it("writes S/L + H/L as it is, below 0.002 too, and says that GSAS-II floors it on its side", () => {
      const small = refinementBundle("gsas2", structure, powder, asym(0.0004, 0.0004));
      expect(Number(shl(small))).toBeCloseTo(0.0008, 12);
      expect(file(small, "README.txt")).toContain(FLOOR);
      // The user's file, patched: the same.
      const patched = refinementBundle("gsas2", structure, powder, { ...asym(0.0004, 0.0004), rawInstrument: cwInstprm });
      expect(Number(shl(patched))).toBeCloseTo(0.0008, 12);
      // At 0.002 or more the two programs agree: no note.
      const large = refinementBundle("gsas2", structure, powder, asym(0.01, 0.01));
      expect(Number(shl(large))).toBeCloseTo(0.02, 12);
      expect(file(large, "README.txt")).not.toContain(FLOOR);
    });

    it("writes 0 when the fit has no asymmetry, with the same note", () => {
      const off = refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings });
      expect(shl(off)).toBe("0");
      expect(file(off, "README.txt")).toContain(FLOOR);
      expect(file(off, "README.txt")).toContain("no axial asymmetry in the fit");
      // The user's file had SH/L 0.002; the fit drew none.
      expect(shl(refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings, rawInstrument: cwInstprm }))).toBe("0");
      // A bundle with no fit at all: generated with 0, and the note.
      const plain = gsas2Bundle(structure, powder);
      expect(shl(plain)).toBe("0");
      expect(file(plain, "README.txt")).toContain(FLOOR);
      // The user's file sent verbatim keeps what it says.
      expect(file(gsas2Bundle(structure, powder, { rawInstrument: cwInstprm }), "hb2a.instprm")).toContain("SH/L:0.002");
    });

    it("says when S/L and H/L differ: GSAS-II has their sum only", () => {
      const e = refinementBundle("gsas2", structure, powder, asym(0.02, 0.005));
      expect(Number(shl(e))).toBeCloseTo(0.025, 12);
      expect(file(e, "README.txt")).toContain("S/L 0.02 and H/L 0.005 are written as SH/L = 0.025: GSAS-II has their sum only and takes the two as equal");
      expect(file(refinementBundle("gsas2", structure, powder, asym(0.01, 0.01)), "README.txt")).not.toContain("takes the two as equal");
    });
  });

  for (const [what, make, phaseVars] of cwBundles) {
    it(`${what}: Mustrain 0, LGmix 1, Size GSAS2_NO_SIZE on every phase`, () => {
      const e = make();
      const script = file(e, "build_gpx.py");
      expect(script).toContain(block(phaseVars));
      // Once, after the histogram (whose HAP entries it edits) and before the save.
      expect(script.match(/_hap\['Size'\]\[1\]\[0\]/g)).toHaveLength(1);
      expect(script.indexOf("add_powder_histogram")).toBeLessThan(script.indexOf("for _phase in"));
      expect(script.indexOf("for _phase in")).toBeLessThan(script.indexOf("gpx.save()"));
      const readme = file(e, "README.txt");
      expect(readme).toMatch(/Sample broadening: in this constant-wavelength fit, X and Y of \S+\.instprm hold the whole Lorentzian\nwidth, instrument and sample together\./);
      expect(readme).toContain("a new\nphase starts at Size 1 um and Mustrain 1000");
      expect(readme).toContain(`Mustrain to 0 (LGmix 1) and its Size to ${GSAS2_NO_SIZE} um`);
      expect(readme).toContain("An import through the GUI (Option B) starts from GSAS-II's defaults instead: set Mustrain to 0 there.");
    });
  }

  it("the refined X and Y go into the .instprm unchanged: only the script and the README carry the fix", () => {
    const e = refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings });
    const instprm = file(e, "MnO.instprm");
    expect(instprm).toContain("\nX:3.5\n");
    expect(instprm).toContain("\nY:7.25\n");
  });

  it("a uniaxial size or microstrain model is named as the width X and Y do not hold", () => {
    const uni = (perp: "anisoSizePerp" | "mustrainPerp", par: "anisoSizePar" | "mustrainPar"): string => {
      const params: RefinementParameter[] = [
        ...xy,
        { id: "perp", label: "perp", kind: perp, value: 2, initialValue: 2, fixed: false },
        { id: "par", label: "par", kind: par, value: 4, initialValue: 2, fixed: false },
      ];
      const bindings: ParameterBinding[] = [
        ...xyBindings,
        { parameterId: "perp", kind: perp, targetId: "p" },
        { parameterId: "par", kind: par, targetId: "p", axis: [0, 0, 1] },
      ];
      return file(refinementBundle("gsas2", structure, powder, { params, bindings }), "README.txt");
    };
    const size = uni("anisoSizePerp", "anisoSizePar");
    expect(size).toContain("width, instrument and sample together (but for the fit's uniaxial crystallite size, not carried: see below). GSAS-II adds");
    expect(size).toContain("Not carried by these files (re-add in GSAS-II if needed): uniaxial crystallite size.");
    const strain = uni("mustrainPerp", "mustrainPar");
    expect(strain).toContain("(but for the fit's uniaxial microstrain, not carried: see below)");
    // Without one, the sentence is plain.
    expect(file(refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings }), "README.txt"))
      .toContain("width, instrument and sample together. GSAS-II adds each phase's Size and Mustrain to X and Y");
  });

  it("the README gives what GSAS-II's largest typed Size (10 um) still adds at the bundle's wavelength", () => {
    // 1.8·λ/(π·10) centidegrees per 1/cosθ: 0.0859 at 1.5 Å, 0.0883 at 1.5406 Å.
    expect(file(gsas2Bundle(structure, powder), "README.txt")).toContain("which still adds 0.0859/cos(theta) centidegrees");
    expect(file(gsas2Bundle(structure, xray), "README.txt")).toContain("which still adds 0.0883/cos(theta) centidegrees");
    // The script's own Size is not exactly none: 1.8·λ/(π·10⁶) centidegrees per 1/cosθ, 5.7·10⁻⁹·λ degrees.
    expect(file(gsas2Bundle(structure, powder), "README.txt")).toContain(`the script's ${GSAS2_NO_SIZE} um adds 8.59e-7/cos(theta) centidegrees.`);
    expect(file(gsas2Bundle(structure, xray), "README.txt")).toContain(`the script's ${GSAS2_NO_SIZE} um adds 8.83e-7/cos(theta) centidegrees.`);
  });

  it("the README says a phase added by hand starts at GSAS-II's defaults", () => {
    // The script sets the phases it adds; one re-added in GSAS-II (a magnetic phase, say) is a new phase there.
    for (const e of [gsas2Bundle(structure, powder), refinementBundle("gsas2", structure, powder, { params: xy, bindings: xyBindings, phases: [second] })]) {
      expect(file(e, "README.txt")).toContain([
        "A phase added by hand to the project the script built (a magnetic phase re-added in GSAS-II, for one)",
        "starts at GSAS-II's defaults too (Size 1 um, Mustrain 1000): set its Mustrain to 0 and its Size as above.",
      ].join("\n"));
    }
  });

  it("time of flight and single crystal are untouched: no constant-wavelength lines", () => {
    for (const e of [
      gsas2Bundle(structure, tofPowder, { instrument: { kind: "tof", difC: 22585.8 } }),
      refinementBundle("gsas2", structure, tofPowder, { params: [], bindings: [], phases: [second], instrument: { kind: "tof", difC: 22585.8 } }),
      gsas2Bundle(structure, single),
    ]) {
      expect(file(e, "build_gpx.py")).not.toMatch(/Mustrain|Size|constant-wavelength/);
      expect(file(e, "README.txt")).not.toMatch(/Sample broadening|constant-wavelength/);
    }
  });
});
