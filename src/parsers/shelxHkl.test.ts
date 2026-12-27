import { describe, it, expect } from "vitest";
import { cifRadiation, parseShelxHkl, parseFcf } from "@/parsers/shelxHkl";

describe("CIF radiation", () => {
  const tag = "_diffrn_radiation_wavelength";
  it.each([
    ["7.1073e-1", 0.71073], ["'3/2'", 1.5], ['\n"7.1073D-1(2)"', 0.71073], ["1.5418(2)", 1.5418],
  ] as const)("reads the whole value %s", (raw, wavelength) => {
    expect(cifRadiation(`${tag} ${raw} # comment`)).toEqual({ wavelength });
  });

  it.each(["1,54", "1.5x", "1/0", "1e400"])("refuses %s by name", (raw) => {
    expect(() => cifRadiation(`${tag} ${raw}`)).toThrow(`${tag} "${raw}" is not a CIF number`);
  });

  it.each(["0", "-1/2"])("refuses nonpositive %s", (raw) => {
    expect(() => cifRadiation(`${tag} ${raw}`)).toThrow(`${tag} "${raw}"`);
  });

  it("ignores unknowns and tags inside embedded files", () => {
    for (const value of ["", `${tag} ?`, `${tag} .`]) {
      expect(cifRadiation(`_shelx_hkl_file\n;\n${tag} 9\n;\n${value}`)).toBeNull();
    }
    expect(cifRadiation(`_shelx_res_file
;
${tag} 9
_diffrn_radiation_probe neutron
;
${tag} 1.25
_diffrn_radiation_type
'Mo K\\a' # label`)).toEqual({ kind: "xray", wavelength: 1.25, name: "Mo Kα" });
  });

  it("reads a loop with one distinct wavelength, the type and the probe", () => {
    const loop = `loop_\n_diffrn_radiation_type\n${tag.toUpperCase()}\n_diffrn_radiation_probe\n'beam A' '3/2'\n'neutron'`;
    for (const extra of ["", "\n'beam A' 1.50 neutron", "\n? . ?"]) {
      expect(cifRadiation(loop + extra)).toEqual({ kind: "neutron", name: "beam A", wavelength: 1.5 });
    }
  });

  it("takes radiation from the reflection block", () => {
    const text = `data_other\n${tag} 9\ndata_run\n${tag} 1.25\nloop_\n_refln_index_h _refln_index_k _refln_index_l _refln_F_squared_meas\n1 0 0 123`;
    expect(cifRadiation(text)?.wavelength).toBe(1.25);
  });

  it("checks repeated wavelength items in one block", () => {
    const text = `${tag} 0.71\n${tag} `;
    expect(() => cifRadiation(text + "1.54")).toThrow(/_diffrn_radiation_wavelength.*0\.71.*1\.54/);
    expect(cifRadiation(text + "0.710")?.wavelength).toBe(0.71);
  });

  it("refuses electrons by probe or type and treats gamma as X-rays", () => {
    for (const item of ["_diffrn_radiation_probe", "_diffrn_radiation_type"]) {
      expect(() => cifRadiation(`${tag} 1\n${item} electron`)).toThrow(/electron/i);
      expect(() => cifRadiation(`${item} electron`)).toThrow(/electron/i);
      expect(cifRadiation(`${tag} 1\n${item} gamma`)?.kind).toBe("xray");
    }
  });

  it("distinguishes electron rings from electron measurements", () => {
    const read = (type: string) => cifRadiation(`_diffrn_radiation_type '${type}'`);
    for (const type of ["electron-synchrotron", "electron-storage ring", "DESY electron synchrotron, Hamburg",
      "Electron Synchrotron, beamline P24", "electron synchroton", "electron synchotron", "electron synchoton"]) {
      expect(read(type)).toEqual({ kind: "xray", name: type });
    }
    for (const type of ["electron diffraction", "electron beam", "electrons, 200 kV", "electron diffraction, not a synchrotron"]) {
      expect(() => read(type)).toThrow(/electron radiation/);
    }
    expect(read("proton synchrotron")).toBeNull();
    expect(read("neutrons from an electron synchrotron")?.kind).toBe("neutron");
  });

  it("uses a tube for K-L and unspecified K lines but not K-M or K-N", () => {
    for (const name of ["Cu K-M3", "Cu K-M2,3", "CuK-N3", "In K-M3"]) {
      expect(cifRadiation(`_diffrn_radiation_type '${name}'`)).toEqual({ kind: "xray", name });
    }
    for (const type of ["Cu K-L3", "Cu K-L2,3", "Cu K", "Cu K radiation", "Cu K\\a"]) {
      expect(cifRadiation(`_diffrn_radiation_type '${type}'`)?.tube).toBe("Cu");
    }
  });

  it("reads dotted radiation items and loop columns", () => {
    const text = "loop_\n_diffrn_radiation_wavelength.value _diffrn_radiation.probe\n1.25 neutron\n_diffrn_radiation.type 'beam A'";
    expect(cifRadiation(text)).toEqual({ kind: "neutron", wavelength: 1.25, name: "beam A" });
  });

  it("checks every loop row and names distinct wavelengths", () => {
    const loop = `loop_\n_id\n${tag}\n1 0.71 2 `;
    expect(() => cifRadiation(loop + "1.54")).toThrow(/_diffrn_radiation_wavelength.*0\.71.*1\.54/);
    expect(() => cifRadiation(loop + "1,54")).toThrow(`${tag} "1,54" is not a CIF number`);
  });
});

describe("parseShelxHkl (HKLF 4)", () => {
  it("reads fixed-column 3I4,2F8 rows and stops at the 0 0 0 terminator", () => {
    // Columns: hhhhkkkkllllFFFFFFFFssssssss
    const text = [
      "   1   0   0  253.71    3.42",
      "   2   0   0  118.06    2.90",
      "  -1  -1   2   45.10    1.77",
      "   0   0   0    0.00    0.00",
      "   9   9   9  999.00    9.99", // after terminator — ignored
    ].join("\n");
    const { reflections, skipped } = parseShelxHkl(text);
    expect(reflections).toHaveLength(3);
    expect(reflections[0]).toEqual({ h: 1, k: 0, l: 0, intensity: 253.71, sigma: 3.42 });
    expect(reflections[2]).toEqual({ h: -1, k: -1, l: 2, intensity: 45.1, sigma: 1.77 });
    expect(skipped).toBe(0);
  });

  it("captures batch numbers in column 29 (multi-scan data)", () => {
    const text = [
      "   1   0   0  253.71    3.42   1",
      "   1   0   0  250.10    3.30   2",
    ].join("\n");
    const { reflections, hasBatches } = parseShelxHkl(text);
    expect(hasBatches).toBe(true);
    expect(reflections[1]!.batch).toBe(2);
  });

  it("falls back to whitespace splitting for non-fixed-width rows", () => {
    const text = "1 0 0 253.71 3.42\n2 0 0 118.06 2.90\n";
    const { reflections } = parseShelxHkl(text);
    expect(reflections).toHaveLength(2);
    expect(reflections[0]!.intensity).toBeCloseTo(253.71, 6);
  });

  it("reads an intensity that fills its F8.2 field and butts against l", () => {
    // The whole point of reading by column: "   1   2   310000.00  100.00   1"
    // whitespace-splits into l = 310000, I = 100, σ = 1.
    const { reflections } = parseShelxHkl("   1   2   310000.00  100.00   1\n");
    expect(reflections[0]).toEqual({ h: 1, k: 2, l: 3, intensity: 10000, sigma: 100 });
  });

  it("keeps the forward beam by default and drops it on request", () => {
    // A 0 0 0 row WITH intensity is the forward beam (nuclear) or the satellite
    // at k (fundamental-indexed magnetic); the all-zero row below it ends the data.
    const text = [
      "   0   0   0  120.00    1.00   1",
      "   1   0   0  253.71    3.42   1",
      "   0   0   0    0.00    0.00   0",
    ].join("\n");
    expect(parseShelxHkl(text).reflections).toHaveLength(2);
    const dropped = parseShelxHkl(text, { skipForwardBeam: true });
    expect(dropped.reflections).toHaveLength(1);
    expect(dropped.forwardBeamSkipped).toBe(1);
  });

  it("ignores comment lines instead of counting them as unreadable rows", () => {
    const { reflections, skipped } = parseShelxHkl("! exported by hand\n   1   0   0  253.71    3.42\n");
    expect(reflections).toHaveLength(1);
    expect(skipped).toBe(0);
  });
});

describe("parseShelxHkl refuses HKLF 5", () => {
  // HKLF 5: columns 29–32 hold the twin component; a negative one marks a
  // reflection that overlaps the next row. Read as HKLF 4 they became batches.
  const hklf5 = [
    "   1   0   0  100.00    2.00  -2",
    "   1   0   0  100.00    2.00   1",
    "   0   1   1   50.00    1.50   1",
    "   0   0   0    0.00    0.00   0",
  ].join("\n");

  it("says a file with twin components is HKLF 5, not batches", () => {
    expect(() => parseShelxHkl(hklf5)).toThrow(/HKLF 5/);
    expect(() => parseShelxHkl(hklf5)).toThrow(/twin component/);
  });

  it("refuses any file the structure says is not HKLF 4, and reads HKLF 4 batches as before", () => {
    const batches = "   1   0   0  100.00    2.00   1\n   0   1   1   50.00    1.50   2\n";
    expect(() => parseShelxHkl(batches, { hklf: 5 })).toThrow(/HKLF 5/);
    expect(parseShelxHkl(batches, { hklf: 4 }).hasBatches).toBe(true);
    expect(parseShelxHkl(batches).reflections).toHaveLength(2);
  });
});

describe("parseFcf", () => {
  it("reads an F² CIF reflection loop honoring the header column order", () => {
    const text = [
      "data_test",
      "loop_",
      "_refln_index_h",
      "_refln_index_k",
      "_refln_index_l",
      "_refln_F_squared_meas",
      "_refln_F_squared_sigma",
      "_refln_F_squared_calc",
      " 1 0 0 253.71 3.42 250.0",
      " 2 0 0 118.06 2.90 120.0",
    ].join("\n");
    const { reflections } = parseFcf(text);
    expect(reflections).toHaveLength(2);
    expect(reflections[0]).toEqual({ h: 1, k: 0, l: 0, intensity: 253.71, sigma: 3.42 });
  });

  it("drops a 0 0 0 row on request (a CIF loop has no terminator row)", () => {
    const text = [
      "loop_",
      "_refln_index_h",
      "_refln_index_k",
      "_refln_index_l",
      "_refln_F_squared_meas",
      "_refln_F_squared_sigma",
      " 0 0 0 120.00 1.00",
      " 1 0 0 253.71 3.42",
    ].join("\n");
    expect(parseFcf(text).reflections).toHaveLength(2);
    const dropped = parseFcf(text, { skipForwardBeam: true });
    expect(dropped.reflections).toHaveLength(1);
    expect(dropped.forwardBeamSkipped).toBe(1);
  });

  it("squares F and propagates σ for a LIST 6 (F) loop", () => {
    const text = [
      "loop_",
      "_refln_index_h",
      "_refln_index_k",
      "_refln_index_l",
      "_refln_F_meas",
      "_refln_F_sigma",
      " 1 0 0 10 0.5",
    ].join("\n");
    const { reflections } = parseFcf(text);
    // F=10 → F²=100; σ(F²)=2·F·σ(F)=2·10·0.5=10.
    expect(reflections[0]!.intensity).toBeCloseTo(100, 6);
    expect(reflections[0]!.sigma).toBeCloseTo(10, 6);
  });
});
