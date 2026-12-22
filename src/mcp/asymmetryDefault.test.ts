/**
 * The MCP tools that build their own rows take the axial asymmetry as the
 * app's page does (app/powderSpec.ts loadedCorrections; THY-88): on when the
 * instrument passed in gives S/L and H/L, at the file's values, off
 * otherwise, and `asymmetry` switches it on or off explicitly.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build_refinement, check_fit_range, parse_instrument, parse_powder_data, parse_structure, simulate_pattern } from "@/mcp/tools";
import { TOOL_REGISTRY } from "@/mcp/registry";
import { openedPage } from "@/app/powderPage";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { RefinementParameter } from "@/core/refinement/types";

const DIR = resolve(__dirname, "../../examples/mcp");
const read = (name: string): string => readFileSync(resolve(DIR, name), "utf8");
const INSTPRM = read("mn3ga_30k.instprm"); // SH/L:0.002
const structure = parse_structure({ cif: read("mn3ga_30k_nuclear.cif") }).structure;
const withShl = parse_instrument({ text: INSTPRM });
const pattern = parse_powder_data({ text: read("mn3ga_30k_sim.xye"), filename: "mn3ga_30k_sim.xye", instrument: withShl }).pattern;
const without = parse_instrument({ text: INSTPRM.replace(/^SH\/L:.*\n/m, "") });
const TOF: InstrumentParameters = { kind: "tof", difC: 5000 };
const asym = (ps: readonly RefinementParameter[]) => ps.filter((p) => p.kind === "asymSL" || p.kind === "asymHL").map((p) => [p.id, p.value, p.fixed, p.expression]);

describe("MCP: the axial asymmetry follows the instrument passed in", () => {
  it("build_refinement: on at the file's values when the instrument gives S/L and H/L, as the app's page; off without them", () => {
    const built = build_refinement({ structure, pattern, instrument: withShl });
    expect(asym(built.parameters)).toEqual([["asymSL", 0.001, true, undefined], ["asymHL", 0.001, true, "= asymSL"]]);
    // The app's page on the same files has the same two rows.
    const page = openedPage(structure, withShl, pattern).session;
    expect(asym(built.parameters)).toEqual(asym(page.powderParams));
    expect(asym(build_refinement({ structure, pattern, instrument: without }).parameters)).toEqual([]);
    expect(asym(build_refinement({ structure, pattern }).parameters)).toEqual([]);
  });

  it("left out, it is on only when the instrument gives U, V and W too: never under a made-up V = 0, W = 1 (page and build_refinement alike)", () => {
    // A hand-made instrument: S/L, H/L and U, no V, W. The profile would take V = 0 and W = 1 (app/powderSpec.ts).
    const uOnly: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.54, u: 100, asymmetry: { sl: 0.002, hl: 0.002 } };
    const complete: InstrumentParameters = { ...uOnly, v: -50, w: 30 };
    for (const partial of [uOnly, { ...uOnly, v: -50 }, { ...uOnly, w: 30 }]) {
      expect(asym(openedPage(structure, partial, pattern).session.powderParams)).toEqual([]);
      expect(asym(build_refinement({ structure, pattern, instrument: partial }).parameters)).toEqual([]);
    }
    const rows = [["asymSL", 0.002, true, undefined], ["asymHL", 0.002, true, "= asymSL"]];
    expect(asym(openedPage(structure, complete, pattern).session.powderParams)).toEqual(rows);
    expect(asym(build_refinement({ structure, pattern, instrument: complete }).parameters)).toEqual(rows);
  });

  it("build_refinement: `asymmetry` switches it off, or on without file values (S/L = H/L = 0.01)", () => {
    expect(asym(build_refinement({ structure, pattern, instrument: withShl, asymmetry: false }).parameters)).toEqual([]);
    expect(asym(build_refinement({ structure, pattern, instrument: withShl, asymmetry: true }).parameters).map((r) => r[1])).toEqual([0.001, 0.001]);
    expect(asym(build_refinement({ structure, pattern, instrument: without, asymmetry: true }).parameters).map((r) => r[1])).toEqual([0.01, 0.01]);
  });

  it("refuses an explicit `asymmetry: true` where the correction cannot work, in each tool", () => {
    const tofPattern = { ...pattern, xUnit: "tof" as const, radiation: { kind: "neutron-tof" as const } };
    expect(() => build_refinement({ structure, pattern: tofPattern, instrument: TOF, asymmetry: true })).toThrow(/build_refinement: the axial asymmetry .* constant-wavelength 2θ data/);
    expect(() => build_refinement({ structure, pattern, asymmetry: true })).toThrow(/build_refinement: the axial asymmetry needs the instrument's Caglioti U, V, W/);
    expect(() => check_fit_range({ structure, pattern, asymmetry: true })).toThrow(/check_fit_range: the axial asymmetry needs the instrument's Caglioti U, V, W/);
    expect(() => simulate_pattern({ structure, instrument: TOF, asymmetry: true })).toThrow(/simulate_pattern: the axial asymmetry .* constant-wavelength 2θ data/);
    // U alone is not the Caglioti profile (Codex on #253, P2): V and W would be made up (0 and 1), so it is refused, naming them.
    const uOnly: InstrumentParameters = { kind: "constantWavelength", wavelength: 1.54, u: 0 };
    expect(() => build_refinement({ structure, pattern, instrument: uOnly, asymmetry: true })).toThrow(/build_refinement: the axial asymmetry needs the instrument's Caglioti U, V, W .*; missing: V, W$/);
    expect(() => check_fit_range({ structure, pattern, instrument: uOnly, asymmetry: true })).toThrow(/check_fit_range: the axial asymmetry needs the instrument's Caglioti U, V, W .*; missing: V, W$/);
    expect(() => simulate_pattern({ structure, instrument: uOnly, asymmetry: true })).toThrow(/simulate_pattern: the axial asymmetry needs the instrument's Caglioti U, V, W .*; missing: V, W$/);
    expect(() => build_refinement({ structure, pattern, instrument: { ...uOnly, v: 0 }, asymmetry: true })).toThrow(/; missing: W$/);
    expect(() => build_refinement({ structure, pattern, asymmetry: true })).toThrow(/; missing: U, V, W$/);
    expect(() => build_refinement({ structure, pattern, instrument: { ...uOnly, u: 100, v: -50, w: 30 }, asymmetry: true })).not.toThrow();
    // Left out, nothing is refused: the default follows the instrument.
    expect(() => simulate_pattern({ structure, instrument: TOF })).not.toThrow();
  });

  it("simulate_pattern: draws the tail by default with such an instrument, and `asymmetry: false` draws the symmetric peaks", () => {
    // A strong asymmetry, to see it: S/L = H/L = 0.03.
    const strong = parse_instrument({ text: INSTPRM.replace(/^SH\/L:.*$/m, "SH/L:0.06") });
    const args = { structure, instrument: strong, xMin: 10, xMax: 60, points: 2000 };
    const byDefault = simulate_pattern(args).curves.yCalc;
    const on = simulate_pattern({ ...args, asymmetry: true }).curves.yCalc;
    const off = simulate_pattern({ ...args, asymmetry: false }).curves.yCalc;
    expect(byDefault).toEqual(on);
    const top = Math.max(...off);
    expect(Math.max(...off.map((v, i) => Math.abs(v - byDefault[i]!))) / top).toBeGreaterThan(0.01);
    // Without S/L and H/L in the instrument: symmetric, as before.
    const bare = { structure, instrument: without, xMin: 10, xMax: 60, points: 2000 };
    expect(simulate_pattern(bare).curves.yCalc).toEqual(simulate_pattern({ ...bare, asymmetry: false }).curves.yCalc);
  });

  it("check_fit_range: its own curve is the one build_refinement's rows give", () => {
    const strong = parse_instrument({ text: INSTPRM.replace(/^SH\/L:.*$/m, "SH/L:0.06") });
    const built = build_refinement({ structure, pattern, instrument: strong });
    const own = check_fit_range({ structure, pattern, instrument: strong });
    expect(own).toEqual(check_fit_range({ structure, pattern, instrument: strong, parameters: built.parameters, bindings: built.bindings, profile: built.profile }));
    expect(own).toEqual(check_fit_range({ structure, pattern, instrument: strong, asymmetry: true }));
  });

  it("the three tools describe `asymmetry` in the same words; check_cell_symmetry has none (its Le Bail fit refines its own)", () => {
    const described = (name: string): string | undefined => (TOOL_REGISTRY.find((t) => t.name === name)!.inputSchema as Record<string, { description?: string }>).asymmetry?.description;
    const base = described("build_refinement");
    expect(base).toMatch(/^Axial-divergence asymmetry \(Finger–Cox–Jephcoat S\/L, H\/L\) on constant-wavelength 2θ data\. Left out: on when the instrument gives S\/L and H\/L/);
    expect(described("simulate_pattern")).toBe(base);
    expect(described("check_fit_range")).toBe(`${base} Read only when \`parameters\` are left out.`);
    expect(described("check_cell_symmetry")).toBeUndefined();
  });
});
