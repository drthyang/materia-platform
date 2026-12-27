import { describe, expect, it } from "vitest";
import { exampleStructure } from "@/examples/mn3ga";
import {
  buildSyntheticPowder,
  buildSyntheticSingleCrystal,
  powderBindings,
  singleCrystalBindings,
} from "@/examples/synthetic";
import { parsePowderData } from "@/parsers/powderData";
import { parseHkl } from "@/parsers/hkl";
import { dSpacing } from "@/core/crystal/unitCell";
import { detectDataFormat } from "@/parsers/detectFormat";
import {
  optimalScale,
  powderOptsFromInstrument,
  startingPowderParams,
  startingSxParams,
  isGsasReflectionList,
  loadReflectionDataset,
  describeDrops,
  structuralParameters,
} from "@/app/loadData";

describe("optimalScale", () => {
  it("returns the closed-form least-squares scale", () => {
    // obs = 2·calc exactly ⇒ scale 2.
    expect(optimalScale([2, 4, 6], [1, 2, 3])).toBeCloseTo(2, 10);
  });

  it("falls back to 1 when the calculated pattern is all zero", () => {
    expect(optimalScale([1, 2, 3], [0, 0, 0])).toBe(1);
  });
});

describe("powderOptsFromInstrument", () => {
  it("maps constant-wavelength instruments to a 2θ neutron pattern", () => {
    const opts = powderOptsFromInstrument({ kind: "constantWavelength", wavelength: 1.54 }, "id", "f.xye");
    expect(opts.xUnit).toBe("twoTheta");
    expect(opts.wavelength).toBe(1.54);
    expect(opts.radiation).toEqual({ kind: "neutron", wavelength: 1.54 });
  });

  it("preserves X-ray radiation for constant-wavelength instruments", () => {
    const opts = powderOptsFromInstrument({ kind: "constantWavelength", radiationKind: "xray", wavelength: 0.1665 }, "id", "f.dat");
    expect(opts.xUnit).toBe("twoTheta");
    expect(opts.wavelength).toBe(0.1665);
    expect(opts.radiation).toEqual({ kind: "xray", wavelength: 0.1665 });
  });

  it("maps TOF instruments to a tof pattern", () => {
    const opts = powderOptsFromInstrument({ kind: "tof", difC: 5000 }, "id", "f.dat");
    expect(opts.xUnit).toBe("tof");
    expect(opts.radiation).toEqual({ kind: "neutron-tof" });
  });
});

describe("startingPowderParams", () => {
  it("recovers the data's scale and frees scale + width", () => {
    const structure = exampleStructure();
    // buildSyntheticPowder bakes in TRUE_SCALE = 80; a correct estimate ≈ 80.
    const pattern = buildSyntheticPowder(structure);
    const bindings = powderBindings(structure, pattern.id);
    const params = startingPowderParams(structure, pattern, bindings);

    const scale = params.find((p) => p.id === "scale")!;
    const width = params.find((p) => p.id === "width")!;
    expect(scale.fixed).toBe(false);
    expect(width.fixed).toBe(false);
    // The flat background offset biases the estimate slightly high but it must
    // land in the right ballpark, not the hardcoded default.
    expect(scale.value).toBeGreaterThan(60);
    expect(scale.value).toBeLessThan(100);
  });

  it("parses a hand-written pattern and estimates a positive scale", () => {
    const structure = exampleStructure();
    const truth = buildSyntheticPowder(structure);
    // Round-trip through the text parser the UI actually uses.
    const text = truth.points.map((p) => `${p.x} ${p.yObs}`).join("\n");
    const opts = powderOptsFromInstrument({ kind: "constantWavelength", wavelength: 1.54 }, truth.id, "hand.xy");
    const parsed = parsePowderData(text, opts);
    const bindings = powderBindings(structure, parsed.id);
    const params = startingPowderParams(structure, parsed, bindings);
    expect(params.find((p) => p.id === "scale")!.value).toBeGreaterThan(0);
  });
});

describe("startingSxParams", () => {
  it("recovers the reflection dataset's scale and frees it", () => {
    const structure = exampleStructure();
    const dataset = buildSyntheticSingleCrystal(structure); // TRUE scale = 5
    const bindings = singleCrystalBindings(dataset.id);
    const params = startingSxParams(structure, dataset, bindings);
    const scale = params.find((p) => p.id === "scale")!;
    expect(scale.fixed).toBe(false);
    expect(scale.value).toBeCloseTo(5, 1);
  });

  it("accepts a parsed HKL list", () => {
    const structure = exampleStructure();
    const dataset = buildSyntheticSingleCrystal(structure);
    const text = dataset.reflections.map((r) => `${r.h} ${r.k} ${r.l} ${r.iObs} ${r.sigma ?? 1}`).join("\n");
    const reflections = parseHkl(text);
    expect(reflections.length).toBe(dataset.reflections.length);
    const parsed = { ...dataset, reflections };
    const params = startingSxParams(structure, parsed, singleCrystalBindings(dataset.id));
    expect(params.find((p) => p.id === "scale")!.value).toBeCloseTo(5, 1);
  });
});

describe("loadReflectionDataset", () => {
  it("detects GSAS-II reflection lists", () => {
    expect(isGsasReflectionList("  h k l m d-space TOF wid Fo**2 Fc**2")).toBe(true);
    expect(isGsasReflectionList("1 0 0 12.3 0.4")).toBe(false);
  });

  it("keeps phase reflections and drops those from another cell", () => {
    const structure = exampleStructure();
    const d = (h: number, k: number, l: number) => dSpacing(structure.cell, h, k, l);
    // GSAS-format rows: h k l m d TOF wid Fo2 Fc2 Icorr. Two match the cell, one
    // has a wilfully wrong d-spacing (a different phase) and must be dropped.
    const text = [
      "PWDR foo Reflection List",
      "   h   k   l   m   d-space  TOF  wid  Fo**2  Fc**2  Icorr",
      `   1   0   0   6   ${d(1, 0, 0).toFixed(5)}  1000  1  5.0  4.8  100`,
      `   1   1   0   6   ${d(1, 1, 0).toFixed(5)}  900   1  3.0  3.1  80`,
      `   1   1   1   8   2.57401  800   1  9.0  8.9  100`, // impurity d, not this cell
    ].join("\n");
    const loaded = loadReflectionDataset(text, structure, "ds", "foo.dat");
    expect(loaded.format).toBe("gsas");
    expect(loaded.kept).toBe(2);
    expect(loaded.dropped).toBe(1);
    expect(loaded.dataset.reflections[0]!.iObs).toBe(5.0); // Fo**2 used as iObs
  });
});

describe("structuralParameters", () => {
  it("builds a freed scale plus a freed isotropic B per site", () => {
    const structure = exampleStructure();
    const dataset = buildSyntheticSingleCrystal(structure);
    const { parameters, bindings } = structuralParameters(structure, dataset);
    const scale = parameters.find((p) => p.id === "scale")!;
    expect(scale.fixed).toBe(false);
    // One B parameter per site, all freed, bound to bIso.
    const bParams = parameters.filter((p) => p.kind === "bIso");
    expect(bParams.length).toBe(structure.sites.length);
    expect(bParams.every((p) => !p.fixed)).toBe(true);
    expect(bindings.filter((b) => b.kind === "bIso").length).toBe(structure.sites.length);
  });
});

describe("loadReflectionDataset — the 0 0 0 forward-beam row", () => {
  const structure = exampleStructure();
  const INT = [
    "Crystal",
    "(3i4,2f8.2,i4,6f8.0)",
    "1.0000 0 0",
    "   0   0   0  120.00    0.00   1 0.00000 0.00000 0.00000 0.00000 0.00000 0.00000",
    "  -4 -10   1    0.04    0.02   1-0.42101-0.15770-0.49921-0.10071-0.75733 0.98234",
    "  -3 -11   1    0.18    0.01   1-0.41794-0.01514-0.49563-0.16901-0.76136 0.98550",
    "",
  ].join("\n");

  it("drops it from a nuclear file and reports it apart from other drops", () => {
    const loaded = loadReflectionDataset(INT, structure, "ds", "x_nuc.int");
    expect(loaded.format).toBe("fullprof");
    expect(loaded.kept).toBe(2);
    expect(loaded.dropped).toBe(0);
    expect(loaded.forwardBeamSkipped).toBe(1);
    expect(loaded.dataset.reflections.some((r) => r.h === 0 && r.k === 0 && r.l === 0)).toBe(false);
    expect(describeDrops(loaded)).toBe(" (1 forward-beam 0 0 0 row skipped)");
  });

  it("keeps it in the companion magnetic file (there it is the satellite at k)", () => {
    const loaded = loadReflectionDataset(INT, structure, "ds", "x_mag.int", { role: "magnetic" });
    expect(loaded.kept).toBe(3);
    expect(loaded.forwardBeamSkipped).toBe(0);
    expect(describeDrops(loaded)).toBe("");
  });

  it("ends a free-format SHELX list at the all-zero terminator", () => {
    const loaded = loadReflectionDataset("1 0 0 100 2\n0 0 0 0 0\n", structure, "ds", "x.hkl");
    expect(loaded.format).toBe("shelx");
    expect(loaded.kept).toBe(1);
    expect(loaded.forwardBeamSkipped).toBe(0);
  });

  it("drops the forward beam from a fixed-column .hkl and keeps it for the magnetic partner", () => {
    const text = [
      "   0   0   0  120.00    1.00   1",
      "   1   0   0  253.71    3.42   1",
      "   0   0   0    0.00    0.00   0",
    ].join("\n");
    const nuclear = loadReflectionDataset(text, structure, "ds", "x_nuc.hkl");
    expect(nuclear.kept).toBe(1);
    expect(nuclear.forwardBeamSkipped).toBe(1);
    const mag = loadReflectionDataset(text, structure, "ds", "x_mag.hkl", { role: "magnetic" });
    expect(mag.kept).toBe(2);
    expect(mag.forwardBeamSkipped).toBe(0);
  });
});

/**
 * Regression: both formats used to fall through to the whitespace splitter in
 * `parsers/hkl.ts`, which reads columns 1-5 positionally. That is the wrong
 * parse for each of them, and it fails SILENTLY — a plausible h k l I σ comes
 * back, just not the file's.
 */
describe("loadReflectionDataset — fixed-column .hkl and header-ordered .fcf", () => {
  const structure = exampleStructure();

  it("reads an HKLF 4 row whose intensity fills its F8.2 field (no space before l)", () => {
    // SHELX FORMAT 3I4,2F8.2,I4. I = 10000.00 uses all eight columns, so
    // whitespace-splitting gives l = 310000 and σ = 100 as the intensity.
    const loaded = loadReflectionDataset("   1   2   310000.00  100.00   1\n", structure, "ds", "x.hkl");
    expect(loaded.format).toBe("shelx");
    expect(loaded.dataset.reflections[0]).toEqual({ h: 1, k: 2, l: 3, iObs: 10000, sigma: 100 });
    // What the generic splitter returns for the same row — the bug, pinned.
    expect(parseHkl("   1   2   310000.00  100.00   1\n")[0]).toEqual({ h: 1, k: 2, l: 310000, iObs: 100, sigma: 1 });
  });

  it("takes .fcf intensities from the loop header, not by column position", () => {
    // LIST 4 writes F²calc BEFORE F²meas, so columns 4-6 are calc, meas, sigma:
    // reading positionally makes the calculated intensity the observation.
    const text = [
      "data_x",
      "loop_",
      "_refln_index_h",
      "_refln_index_k",
      "_refln_index_l",
      "_refln_F_squared_calc",
      "_refln_F_squared_meas",
      "_refln_F_squared_sigma",
      "_refln_observed_status",
      "   1   2   3  950.00  1000.00  20.00 o",
    ].join("\n");
    const loaded = loadReflectionDataset(text, structure, "ds", "x.fcf");
    expect(loaded.format).toBe("fcf");
    expect(loaded.dataset.reflections[0]).toEqual({ h: 1, k: 2, l: 3, iObs: 1000, sigma: 20 });
  });

  const loop = "loop_\n_refln_index_h _refln_index_k _refln_index_l _refln_F_squared_meas\n1 2 3 100";
  const embedded = "_shelx_hkl_file\n;\n   1   2   310000.00  100.00   1\n;";
  const wave = "_diffrn_radiation_wavelength";
  const load = (text: string, wavelength?: number) =>
    loadReflectionDataset(text, structure, "ds", "x.fcf", wavelength === undefined ? {} : { wavelength });

  it("uses shared radiation only when the measurement names none", () => {
    const shared = `data_global\n${wave} 0.71073\n`;
    for (const rows of [embedded, loop]) {
      const data = `data_I\n${rows}\n`;
      const other = `data_other\n${wave} 9\n${rows}`;
      expect(load(shared + data + other).dataset.radiation).toMatchObject({
        kind: rows === embedded ? "xray" : "neutron", wavelength: 0.71073,
      });
      expect(() => load(shared + data + `data_meta\n${wave} 2`)).toThrow(/0\.71073.*2/);
      // The wavelength and the probe each on their own: a block that names one of them does not hide the other.
      const named = load(shared + data + "_diffrn_radiation_probe neutron");
      expect(named.dataset.radiation).toEqual({ kind: "neutron", wavelength: 0.71073 });
      expect(named.radiationNamed).toContain("0.71073");
      expect(named.remarks).toBeUndefined();
      expect(load(`data_global\n${wave} 0.71073\n_diffrn_radiation_type 'MoK\\a'\n${data}_diffrn_radiation_probe x-ray`).dataset.radiation).toMatchObject({ kind: "xray", wavelength: 0.71073 });
      // Another wavelength is another measurement: its probe is not taken, and the page says what it assumed.
      const apart = load(`data_global\n${wave} 9\n_diffrn_radiation_probe neutron\n${data}${wave} 1.2`);
      expect(apart.dataset.radiation).toMatchObject({ kind: rows === embedded ? "xray" : "neutron", wavelength: 1.2 });
      expect(apart.remarks?.join()).toMatch(/names no probe/);
    }
  });

  it("reads mmCIF's scattering type, and a free-electron laser as X-rays", () => {
    const item = (text: string): string => `data_I\n${wave} 1.3\n${text}\n${loop}\n`;
    expect(load(item("_diffrn_radiation.pdbx_scattering_type x-ray")).dataset.radiation).toMatchObject({ kind: "xray", wavelength: 1.3 });
    expect(() => load(item("_diffrn_radiation.pdbx_scattering_type electron"))).toThrow(/electron/);
    expect(load(item("_diffrn_radiation_type 'X-ray free electron laser'")).dataset.radiation).toMatchObject({ kind: "xray", wavelength: 1.3 });
  });

  it("skips a placeholder before the embedded measurement", () => {
    const text = `data_empty\n_shelx_hkl_file ?\n${wave} 9\ndata_I\n${wave} 1.25\n${embedded}`;
    expect(load(text).dataset.radiation).toMatchObject({ kind: "xray", wavelength: 1.25 });
  });

  it("keeps embedded HKL when a listing is inside a text field", () => {
    const listing = loop.replace("_meas", "_meas _refln_F_squared_calc") + " 90";
    const out = load(`data_I\n_note\n;\n${listing}\n;\n${embedded}`);
    expect(out.format).toBe("shelx-cif");
    expect(out.dataset.reflections).toEqual([{ h: 1, k: 2, l: 3, iObs: 10000, sigma: 100 }]);
    expect(out.dataset.origin).toBeUndefined();
    const real = load(`data_I\n${listing}\n${embedded}`);
    expect(real.format).toBe("fcf");
    expect(real.dataset.origin).toBe("refinement-listing");
  });

  it("takes a reflection loop's own wavelength before CELL, and keeps CELL if it is unknown", () => {
    const read = (v: string) => load(`data_x\n${wave} ${v}\n_diffrn_radiation_probe neutron\n${loop}`, 0.71);
    expect(read("3/2").dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.5 });
    // The probe the file names stands: neutrons do not take the wavelength of the structure file's X-rays.
    expect(read("?").dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.54 });
    expect(read("?").remarks?.join()).toMatch(/names neutrons but gives no wavelength.*neutrons at 1\.54/);
    expect(load(`data_x\n_diffrn_radiation_probe x-ray\n${loop}`, 0.71).dataset.radiation).toEqual({ kind: "xray", wavelength: 0.71, polarization: 0.5 });
    const assumed = load(`data_x\n${wave} 1.25\n${loop}`, 0.71);
    expect(assumed.dataset.radiation).toEqual({ kind: "xray", wavelength: 1.25, polarization: 0.5 });
    expect(assumed.remarks?.join()).toMatch(/no probe.*assumed X-rays/);
    expect(assumed.radiationNamed).toBeUndefined();
    expect(() => read("1,54")).toThrow('_diffrn_radiation_wavelength "1,54" is not a CIF number');
  });

  it("combines wavelength and probe only from blocks that do not contradict each other", () => {
    const probe = (v: string) => `_diffrn_radiation_probe ${v}\n`;
    const xray = `data_xray\n${wave} 0.71073\n${probe("x-ray")}_diffrn_radiation_type MoK\\a\n`;
    const hkl = "data_m\n_shelx_hkl_file\n;\n   1   0   0  100.00    2.00\n   0   0   0    0.00    0.00\n;\n";
    const at = (text: string) => { const r = load(text); return { ...r.dataset.radiation, named: r.radiationNamed, said: r.remarks?.join() }; };
    // Two probes, one wavelength: none is chosen, and the page says so.
    expect(at(`${xray}data_n\n${probe("neutron")}${wave} ?\n${hkl}`)).toMatchObject({ kind: "xray", wavelength: 0.71073, named: undefined, said: expect.stringMatching(/names X-rays and neutrons.*assumed X-rays/) });
    // The measurement's own wavelength, or its own probe, does not go with another measurement's.
    expect(at(`${xray}data_m\n${wave} 1.2\n${loop}`)).toMatchObject({ kind: "neutron", wavelength: 1.2, named: undefined, said: expect.stringMatching(/names no probe/) });
    expect(at(`${xray}${hkl}${probe("neutron")}${wave} ?\n`)).toMatchObject({ kind: "neutron", wavelength: 1.54, named: undefined, said: expect.stringMatching(/names neutrons but gives no wavelength/) });
    // What the measurement names stands, whatever another block says.
    expect(at(`${xray}${hkl}${probe("neutron")}${wave} 0.71073\n`)).toMatchObject({ kind: "neutron", wavelength: 0.71073 });
    expect(at(`data_o\n${wave} 1,5\n${probe("electron")}${hkl}${wave} 0.71073\n${probe("x-ray")}`)).toMatchObject({ kind: "xray", wavelength: 0.71073 });
    // Blocks that agree still complete each other.
    expect(at(`${xray}${hkl}${probe("x-ray")}`)).toMatchObject({ kind: "xray", wavelength: 0.71073, named: expect.stringContaining("MoKα") });
    // One block that names both.
    expect(at(`data_m\n${wave} 1.54\nloop_\n_diffrn_radiation.pdbx_scattering_type\nx-ray\nneutron\n${loop}`)).toMatchObject({ kind: "neutron", named: undefined, said: expect.stringMatching(/names X-rays and neutrons/) });
    // The same in two types; two probes beside a neutron type; a probe and another type; no neutrons among the two named.
    const types = (...v: string[]) => `loop_\n_diffrn_radiation_type\n${v.join("\n")}\n`;
    const probes = (...v: string[]) => `loop_\n_diffrn_radiation_probe\n${v.join("\n")}\n`;
    expect(at(`data_m\n${wave} 1.54\n${types("MoK\\a", "neutron")}${loop}`)).toMatchObject({ kind: "neutron", named: undefined, said: expect.stringMatching(/names X-rays and neutrons.*assumed neutrons/) });
    expect(at(`${hkl}${wave} 1.54\n${types("MoK\\a", "neutron")}`)).toMatchObject({ kind: "xray", named: undefined, said: expect.stringMatching(/names X-rays and neutrons.*assumed X-rays/) });
    expect(at(`data_m\n${wave} 1.54\n_diffrn_radiation.type neutron\n${probes("x-ray", "neutron")}${loop}`)).toMatchObject({ named: undefined, said: expect.stringMatching(/names X-rays and neutrons/) });
    expect(at(`data_m\n${wave} 1.54\n${probe("x-ray")}_diffrn_radiation_type neutron\n${loop}`)).toMatchObject({ kind: "neutron", said: undefined });
    expect(at(`data_m\n${wave} 1.54\n${probes("x-ray", "electron")}${loop}`)).toMatchObject({ kind: "xray", named: undefined, said: expect.stringMatching(/names X-rays and electrons.*assumed X-rays/) });
    expect(at(`data_m\n${probes("x-ray", "neutron")}${loop}`)).toMatchObject({ kind: "neutron", wavelength: 1.54, said: expect.stringMatching(/names X-rays and neutrons but gives no wavelength/) });
  });

  it.each(["'spallation source'", "reactor", "time-of-flight", "unknown", "n/a", "'Cu(220) monochromator'", "'Cu (111)'", "'In-house reactor'", "in-pile", "'10 K beam'", "'Ni filter'", "KBr", "KAPPA", "'Felix beam'", "'proton storage ring'", "'proton synchrotron'", "'sample temperature in K'", "'in K'", "'Cu Kappa'", "'Mo Kbar'", "'Cu Kalphabet'"])("a type that says no probe names none: %s", (type) => {
    const r = load(`data_m\n${wave} 1.3\n_diffrn_radiation_type ${type}\n${loop}`);
    expect(r.dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.3 });
    expect(r.radiationNamed).toBeUndefined();
    expect(r.remarks?.join()).toMatch(/no probe/);
  });

  it.each(["MoK\\a", "'Mo K\\a'", "MoK\\a~1~", "CuKa1", "'Cu K\\b'", "'Ag K-L~3~'", "Mo", "synchrotron", "gamma", "'X-ray free-electron laser'", "xfel", "x-ray", "Xray", "MoK\\\\a", "MoK~\\a~", "MoK<i>\\a</i>", "MoK(alpha)", "Mo_K\\a", "MoK", "'Cu radiation'", "X–ray", "Synchroton", "'rotating anode'", "'free  electron laser'", "'electron storage ring'", "'SnK\\a'", "undulator", "'sealed tube'", "InK", "'In K\\a'", "'Cu Kalpha, 40 kV'"])("a type of X-rays: %s", (type) => {
    expect(load(`data_m\n${wave} 1.3\n_diffrn_radiation_type ${type}\n${loop}`).dataset.radiation.kind).toBe("xray");
  });

  it.each([
    ["type 'Mo K\\a'", 0.71073, "Mo Kα"], ["type CuKa1", 1.54184, "Cu Kα"], ["type CUK\\a", 1.54184, "Cu Kα"], ["type 'Ag K-L~3~'", 0.56087, "Ag Kα"],
    ["type MoK", 0.71073, "Mo Kα"], ["type InK\\a", 0.5136, "In Kα"], ["type 'Cu radiation'", 1.54184, "Cu Kα"],
    // No tube, one that is not in the table, or another line: the default, and the line says so.
    ["probe x-ray", 0.71073, "Mo Kα"], ["type synchrotron", 0.71073, "Mo Kα"], ["type 'Rh K\\a'", 0.71073, "Mo Kα"], ["type 'Cu K\\b'", 0.71073, "Mo Kα"],
  ])("a CIF that names X-rays and no wavelength is X-rays, the wavelength assumed: %s", (item, wavelength, line) => {
    for (const rows of [loop, embedded]) {
      const r = load(`data_m\n_diffrn_radiation_${item}\n${rows}`);
      expect(r.dataset.radiation).toEqual({ kind: "xray", wavelength, polarization: 0.5 });
      expect(r.radiationNamed).toBeUndefined();
      expect(r).toMatchObject({ ownRadiation: "probe", radiationAssumed: true });
      expect(r.remarks).toEqual([`The CIF names X-rays but gives no wavelength. MATERIA assumed X-rays at ${wavelength} Å (${line}). Change it if that is wrong`]);
    }
  });

  it.each(["electron synchrotron", "Cu K-M3", "Cu K-M2,3", "CuK-N3"])("uses the CIF wavelength or assumes Mo Kα for %s", (type) => {
    for (const rows of [loop, embedded]) {
      const text = `data_m\n_diffrn_radiation_type '${type}'\n${rows}`;
      const given = load(`${text}\n${wave} 1.2`);
      expect(given.dataset.radiation).toMatchObject({ kind: "xray", wavelength: 1.2 });
      expect(given.radiationNamed).toContain(type);
      const assumed = load(text);
      expect(assumed.dataset.radiation).toMatchObject({ kind: "xray", wavelength: 0.71073 });
      expect(assumed.remarks).toEqual(["The CIF names X-rays but gives no wavelength. MATERIA assumed X-rays at 0.71073 Å (Mo Kα). Change it if that is wrong"]);
    }
  });

  it.each([["electron", "neutron"], ["neutron", "electron"]])("reports both probe %s and type %s", (probe, type) => {
    for (const rows of [loop, embedded]) {
      const text = `data_m\n_diffrn_radiation_probe ${probe}\n_diffrn_radiation_type ${type}\n${rows}`;
      const given = load(`${text}\n${wave} 1.2`);
      expect(given.dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.2 });
      expect(given.remarks).toEqual(["The CIF gives λ 1.2 Å but names neutrons and electrons. MATERIA assumed neutrons. Change the probe if that is wrong"]);
      const assumed = load(text);
      expect(assumed.dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.54 });
      expect(assumed.remarks).toEqual(["The CIF names neutrons and electrons but gives no wavelength. MATERIA used neutrons at 1.54 Å"]);
    }
  });

  it("still refuses an electron type beside an X-ray probe", () => {
    expect(() => load(`data_m\n_diffrn_radiation_probe x-ray\n_diffrn_radiation_type electron\n${loop}`)).toThrow(/electron radiation/);
  });

  it("assumes no tube where the CIF names two, and leaves electrons out of a choice", () => {
    const types = (...v: string[]) => `data_m\nloop_\n_diffrn_radiation_type\n${v.join("\n")}\n`;
    const at = (text: string) => { const r = load(text); return { ...r.dataset.radiation, said: r.remarks?.join() }; };
    expect(at(`${types("CuK\\a", "AgK\\a")}${loop}`)).toMatchObject({ kind: "xray", wavelength: 0.71073 });
    expect(at(`${types("CuK\\a", "electron")}${loop}`)).toMatchObject({ kind: "xray", said: expect.stringMatching(/names X-rays and electrons.*assumed X-rays/) });
    for (const rows of [loop, embedded]) {
      expect(at(`${types("neutron", "electron")}${wave} 1.2\n${rows}`)).toMatchObject({ kind: "neutron", wavelength: 1.2, said: expect.stringMatching(/names neutrons and electrons.*assumed neutrons/) });
      expect(at(`${types("neutron", "electron")}${rows}`)).toMatchObject({ kind: "neutron", wavelength: 1.54 });
    }
  });

  it("measures a SHELX file at the wavelength its structure file's CELL gives, as X-rays", () => {
    // This .hkl carries no radiation; a SHELX .ins/.res loaded as the structure does (CELL λ a b c …).
    const loaded = loadReflectionDataset("   1   2   3  100.00    2.00   1\n", structure, "ds", "x.hkl", { wavelength: 0.71073 });
    expect(loaded.dataset.radiation).toEqual({ kind: "xray", wavelength: 0.71073, polarization: 0.5 });
    expect(loaded.radiationNamed).toBe("X-ray, λ 0.71073 Å, as the structure file's CELL gives it");
    // Without it, the file's own default and no claim about the radiation.
    expect(loadReflectionDataset("   1   2   3  100.00    2.00   1\n", structure, "ds", "x.hkl").radiationNamed).toBeUndefined();
  });

  it("still reads a hand-edited free-format .hkl", () => {
    const loaded = loadReflectionDataset("1 0 0 253.71 3.42\n2 0 0 118.06 2.90\n", structure, "ds", "x.hkl");
    expect(loaded.kept).toBe(2);
    expect(loaded.dataset.reflections[0]!.iObs).toBeCloseTo(253.71, 6);
  });

  it("leaves a plain h k l I σ list on the generic reader", () => {
    const loaded = loadReflectionDataset("1 0 0 253.71 3.42\n", structure, "ds", "peaks.txt");
    expect(loaded.format).toBe("list");
    expect(loaded.dataset.reflections[0]!.iObs).toBeCloseTo(253.71, 6);
  });
});

describe("loadReflectionDataset — the measurement a SHELXL CIF embeds", () => {
  const cif = `data_1b
_diffrn_radiation_wavelength      0.71073
_diffrn_radiation_type            MoK\\a
_shelx_res_file
;
TITL 1b
END
;
_shelx_hkl_file
;
  -2   0   0  125.59    3.55
   2   0   0  114.06    3.56
   1   2   3   10.00    0.50
   0   0   0    0.00    0.00
;
_shelx_hkl_checksum   47345
`;

  it("reads the .hkl in _shelx_hkl_file, each measurement as it was, at the radiation the CIF names", () => {
    const loaded = loadReflectionDataset(cif, exampleStructure(), "1b-hkl", "1b.cif");
    expect(loaded.format).toBe("shelx-cif");
    expect(loaded.dataset.reflections).toEqual([
      { h: -2, k: 0, l: 0, iObs: 125.59, sigma: 3.55 },
      { h: 2, k: 0, l: 0, iObs: 114.06, sigma: 3.56 },
      { h: 1, k: 2, l: 3, iObs: 10, sigma: 0.5 },
    ]);
    expect(loaded.dataset.radiation).toEqual({ kind: "xray", wavelength: 0.71073, polarization: 0.5 });
    expect(loaded.radiationNamed).toBe("X-ray MoKα, λ 0.71073 Å, as the CIF names it");
    expect(detectDataFormat({ text: cif, filename: "1b.cif" }).dataType).toBe("single-crystal");
  });

  it("refuses an embedded HKLF 5 measurement: by the twin components, or by the HKLF line of the embedded .res", () => {
    const twinned = cif.replace("   2   0   0  114.06    3.56", "   2   0   0  114.06    3.56  -2\n   2   0   0  114.06    3.56   1");
    expect(() => loadReflectionDataset(twinned, exampleStructure(), "1b-hkl", "1b.cif")).toThrow(/HKLF 5/);
    const declared = cif.replace("TITL 1b\nEND", "TITL 1b\nHKLF 5\nEND");
    expect(() => loadReflectionDataset(declared, exampleStructure(), "1b-hkl", "1b.cif")).toThrow(/HKLF 5/);
  });

  it("refuses a .hkl the structure file says is HKLF 5", () => {
    const hkl = "   1   0   0  100.00    2.00   1\n   0   1   1   50.00    1.50   2\n   0   0   0    0.00    0.00   0\n";
    expect(() => loadReflectionDataset(hkl, exampleStructure(), "x-hkl", "x.hkl", { wavelength: 0.71073, hklf: 5 })).toThrow(/HKLF 5/);
    expect(loadReflectionDataset(hkl, exampleStructure(), "x-hkl", "x.hkl", { wavelength: 0.71073, hklf: 4 }).kept).toBe(2);
  });
});
