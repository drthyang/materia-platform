import { describe, it, expect } from "vitest";
import { statedTemperature } from "@/parsers/statedTemperature";

describe("the sample temperature a data file states", () => {
  it("reads a header's temperature in K, and a CIF's ambient temperature", () => {
    expect(statedTemperature("# Sample: Fe3O4\n# Temperature: 10 K\n1 2 3\n")).toEqual({ kind: "stated", temperature: { kelvin: 10, text: "# Temperature: 10 K" } });
    expect(statedTemperature("temp=4.2K\n10 20 1")).toMatchObject({ kind: "stated", temperature: { kelvin: 4.2 } });
    expect(statedTemperature("# measured at T = 300 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 300 } });
    expect(statedTemperature("Sample temperature was 100 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 100 } });
    expect(statedTemperature("# Temperature: 10 ± 0.05 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 10 } });
    expect(statedTemperature("data_x\n_diffrn_ambient_temperature 100(2)\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 100 } });
    // The same temperature stated twice is one temperature.
    expect(statedTemperature("# temperature 10 K\n# T = 10.0 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 10 } });
  });

  it("states nothing for a placeholder 0 K, a sample name, a number without a unit, or no header", () => {
    // The NOMAD reduction's header: "at temperature 0.0 K" is its placeholder; "_at_300K" is a name.
    expect(statedTemperature("Sample Run: 160894\n# GaTa4Se8_at_300K at temperature 0.0 K.\n# Sample Temperature\nBANK 1 2999 2999 SLOG 448 19491 0.0012583 0 FXYE\n")).toEqual({ kind: "none" });
    expect(statedTemperature("# temperature 300\n")).toEqual({ kind: "none" });
    expect(statedTemperature("10.0 100 10\n10.1 120 11\n")).toEqual({ kind: "none" });
    expect(statedTemperature(null)).toEqual({ kind: "none" });
  });

  it("gives none when the file states two different temperatures", () => {
    const r = statedTemperature("# temperature 10 K\n# temperature 300 K\n");
    expect(r.kind).toBe("conflicting");
  });

  it("gives none for two values however close (10 K and 10.4 K), and reads a CIF's exponent (1e2 is 100 K)", () => {
    expect(statedTemperature("# Temperature 10 K\n# Temperature 10.4 K\n").kind).toBe("conflicting");
    expect(statedTemperature("# Temperature 10 K\n# T = 10.0 K\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 10 } });
    expect(statedTemperature("data_x\n_diffrn_ambient_temperature 1e2\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 100 } });
    expect(statedTemperature("data_x\n_diffrn_ambient_temperature 1.5E2(3)\n")).toMatchObject({ kind: "stated", temperature: { kelvin: 150 } });
  });
});

describe("the coordinator's rule (review round 2 of #194): only the sample's or the measurement's temperature", () => {
  it("reads none from a line that states another temperature, a second one, a range or a rate", () => {
    for (const line of [
      "Target temperature: 100 K", "T = 10 K to 300 K", "Debye temperature = 428 K", "Curie temperature: 1043 K",
      "below the Neel temperature 118 K, data at 10K", "Maximum temperature 450 K", "Base temperature 1.8 K",
      "annealed at temperature 1073 K", "annealed at T = 900 K, measured at 300 K", "Heating rate: temperature 2 K/min",
      "Temperature 10K→300K", "Temperature 10K .. 300K", "Temperature 10 K and 300 K",
      "# Temperature stability: ±0.05 K", "# ΔT = 0.5 K", "# Temperature range 10 K to 300 K",
      // Not at the start of the line, or not in kelvin: a missed reading is safe.
      "Title run 123 temp=4.2K", "# temperature 25 °C",
    ]) expect(statedTemperature(`${line}\n`), line).toEqual({ kind: "none" });
  });
});
