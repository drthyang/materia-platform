import { describe, it, expect } from "vitest";
import { parse_single_crystal_data } from "@/mcp/tools";

describe("parse_single_crystal_data — the 0 0 0 forward-beam row", () => {
  const text = "0 0 0 5000 10\n1 0 0 100 2\n1 1 0 50 2\n";

  it("drops it by default and reports the count", () => {
    const out = parse_single_crystal_data({ text });
    expect(out.kept).toBe(2);
    expect(out.forwardBeamSkipped).toBe(1);
    expect(out.dataset.reflections.some((r) => r.h === 0 && r.k === 0 && r.l === 0)).toBe(false);
  });

  it("skipForwardBeam:false keeps it (a fundamental-indexed magnetic file)", () => {
    const out = parse_single_crystal_data({ text, skipForwardBeam: false });
    expect(out.kept).toBe(3);
    expect(out.forwardBeamSkipped).toBe(0);
  });
});

describe("parse_single_crystal_data — format routing", () => {
  const rows = "loop_\n_refln_index_h _refln_index_k _refln_index_l _refln_F_squared_meas\n1 0 0 10";

  it("reports the assumed probe for a CIF wavelength alone", () => {
    const read = (data: string) => parse_single_crystal_data({ text: `data_I\n_diffrn_radiation_wavelength 1.25\n${data}` });
    const loop = read(rows);
    expect(loop.dataset.radiation).toEqual({ kind: "neutron", wavelength: 1.25 });
    expect(loop.note).toMatch(/no probe.*assum.*neutron/i);
    expect(read("_shelx_hkl_file\n;\n1 0 0 10 2\n;").note).toMatch(/no probe.*assum.*X-ray/i);
  });

  it("keeps the named probe and says the wavelength it assumed", () => {
    const out = parse_single_crystal_data({ text: `data_I\n_diffrn_radiation_type MoK\\a\n${rows}` });
    expect(out.dataset.radiation).toEqual({ kind: "xray", wavelength: 0.71073, polarization: 0.5 });
    expect(out.note).toMatch(/X-rays.*no wavelength.*assumed X-rays at 0\.71073 Å \(Mo Kα\)/);
  });

  it.each([
    ["x.cif", "_shelx_hkl_file\n;\n   1   2   3  100.00    2.00\n;"],
    ["x.fcf", "loop_\n_refln_index_h _refln_index_k _refln_index_l _refln_F_squared_meas _refln_F_squared_sigma\n1 2 3 100 2"],
  ])("reads or refuses the wavelength in %s", (name, rows) => {
    const read = (value: string) => parse_single_crystal_data({ name, text: `data_x\n_diffrn_radiation_wavelength ${value}\n_diffrn_radiation_probe x-ray\n${rows}\n` });
    expect(() => read("1,54")).toThrow('_diffrn_radiation_wavelength "1,54" is not a CIF number');
    const out = read("7.1073D-1");
    expect(out.dataset.radiation).toEqual({ kind: "xray", wavelength: 0.71073, polarization: 0.5 });
    expect(out.dataset.reflections).toEqual([{ h: 1, k: 2, l: 3, iObs: 100, sigma: 2 }]);
    expect(out.note).toContain("7.1073D-1 as 0.71073");
  });

  it("reads a named .hkl by fixed column, so a wide intensity is not split into l", () => {
    const row = "   1   2   310000.00  100.00   1" + "\n";
    const out = parse_single_crystal_data({ text: row, name: "x.hkl" });
    expect(out.format).toBe("shelx");
    expect(out.dataset.reflections[0]).toEqual({ h: 1, k: 2, l: 3, iObs: 10000, sigma: 100 });
  });

  it("takes .fcf intensities from the loop header (LIST 4 writes calc before meas)", () => {
    const text = [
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
    const out = parse_single_crystal_data({ text, name: "x.fcf" });
    expect(out.format).toBe("fcf");
    expect(out.dataset.reflections[0]).toEqual({ h: 1, k: 2, l: 3, iObs: 1000, sigma: 20 });
  });

  it("leaves an unnamed plain list on the free-format reader", () => {
    const out = parse_single_crystal_data({ text: "1 0 0 100 2" + "\n" });
    expect(out.format).toBe("list");
    expect(out.dataset.reflections[0]!.iObs).toBe(100);
  });
});
