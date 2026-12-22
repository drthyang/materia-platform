/**
 * Task 008: a moment given in Cartesian components is the same vector as in
 * crystal-axis components, so every reader of its numbers must show the same
 * thing: the structure views' arrows, the report's moment table and |m| (both
 * layouts), the |m| range, the canonical sign, the CIF and the mCIF. The known
 * answer is worked out by hand from the cell (a along x, b in the xy plane):
 * in a hexagonal cell b̂ = (−½, √3/2, 0), so 2 µB along b is (−1, √3, 0) in
 * Cartesian components; in a monoclinic cell (β = 100°) ĉ = (cos β, 0, sin β).
 * A crystal-axis model's numbers are unchanged, bit for bit. Invented crystals.
 */
import { describe, expect, it } from "vitest";
import type { StructureModel, UnitCell } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { Vec3 } from "@/core/math/types";
import { buildSpaceGroup } from "@/core/crystal/spaceGroups";
import { momentEntriesFrom } from "@/core/crystal/cellExpansion";
import { globalMomentSign } from "@/core/magnetic/canonicalize";
import { momentAlongAxes, momentCartesian } from "@/core/magnetic/moment";
import { momentRows, type ReportMagnetic } from "@/core/export/report";
import { magneticMarkdown } from "@/core/export/reportMarkdownFrozen";
import { momentRange } from "@/app/reportInputs";
import { magneticStructureToMcif } from "@/core/export/cif";
import { interpretStructure } from "@/core/diagnostics/interpret";
import { momentViews } from "@/agent/magneticPort";
import { buildView } from "@/mcp/refs";
import { buildMagneticModel } from "@/core/magnetic/momentModel";
import { modelAlongAxes } from "@/core/magnetic/moment";
import { applyMagneticMoments } from "@/core/workflow/magnetic";
import { fileMomentRows } from "@/app/powderPage";

const rad = Math.PI / 180;
const cases: { name: string; cell: UnitCell; group: string; along: Vec3; cartesian: Vec3; sinAlong: Vec3 }[] = [
  // 2 µB along b: (−1, √3, 0) in Cartesian components.
  { name: "hexagonal, γ = 120°", cell: { a: 5, b: 5, c: 6, alpha: 90, beta: 90, gamma: 120 }, group: "P 3", along: [0, 2, 0], cartesian: [-1, Math.sqrt(3), 0], sinAlong: [1, 1, 0] },
  // 1.5 µB along c: (1.5 cos 100°, 0, 1.5 sin 100°).
  { name: "monoclinic, β = 100°", cell: { a: 5, b: 6, c: 7, alpha: 90, beta: 100, gamma: 90 }, group: "P 1 2 1", along: [0, 0, 1.5], cartesian: [1.5 * Math.cos(100 * rad), 0, 1.5 * Math.sin(100 * rad)], sinAlong: [0.5, 0, 0.5] },
];

for (const c of cases) {
  const structure = {
    id: "s", name: "s", cell: c.cell, spaceGroup: buildSpaceGroup(c.group, c.cell),
    sites: [{ label: "Mn", element: "Mn", position: [0.3, 0.1, 0.2], occupancy: 1, adp: { kind: "isotropic", bIso: 0.3 } }],
  } as StructureModel;
  const model = (frame: "crystallographic" | "cartesian", components: Vec3, sinComponents?: Vec3, k: Vec3 = [0, 0, 0]): MagneticModel => ({
    id: "m", structureId: "s", propagation: [k],
    moments: [{ siteLabel: "Mn", formFactorId: "Mn2", frame, components, ...(sinComponents ? { sinComponents } : {}) }],
  });
  const crystal = model("crystallographic", c.along);
  const cartesian = model("cartesian", c.cartesian);
  const section = (magnetic: MagneticModel): ReportMagnetic => ({ magnetic, k: magnetic.propagation[0]!, group: { symbol: c.group }, params: [], status: "s", structure });

  describe(`task 008, ${c.name}: the same moment in either frame`, () => {
    it("the known answer: the Cartesian numbers are that vector along the crystal axes, with its length", () => {
      momentAlongAxes(c.cell, cartesian.moments[0]!).components.forEach((v, i) => expect(v).toBeCloseTo(c.along[i]!, 12));
      momentCartesian(c.cell, crystal.moments[0]!).forEach((v, i) => expect(v).toBeCloseTo(c.cartesian[i]!, 12));
      expect(Math.hypot(...c.cartesian)).toBeCloseTo(Math.hypot(...c.along), 12);
    });

    it("the structure views' arrows (moment entries): the same; a crystal-axis model's own numbers", () => {
      const sinCart = momentCartesian(c.cell, { siteLabel: "Mn", frame: "crystallographic", components: c.sinAlong });
      const [a, b] = [momentEntriesFrom(model("crystallographic", c.along, c.sinAlong, [0, 0, 0.25]), c.cell)[0]!, momentEntriesFrom(model("cartesian", c.cartesian, sinCart, [0, 0, 0.25]), c.cell)[0]!];
      b.components.forEach((v, i) => expect(v).toBeCloseTo(a.components[i]!, 12));
      b.sinComponents!.forEach((v, i) => expect(v).toBeCloseTo(a.sinComponents![i]!, 12));
      expect(a.components).toEqual(c.along);
      expect(a.sinComponents).toEqual(c.sinAlong);
    });

    it("the report's moment table and |m|, in both layouts", () => {
      const [a, b] = [momentRows(section(crystal), structure)[0]!, momentRows(section(cartesian), structure)[0]!];
      expect(a.components).toEqual(c.along);
      b.components.forEach((v, i) => expect(v).toBeCloseTo(c.along[i]!, 12));
      expect(b.magnitude).toBeCloseTo(Math.hypot(...c.along), 12);
      expect(a.magnitude).toBeCloseTo(Math.hypot(...c.along), 12);
      expect(magneticMarkdown(section(cartesian), structure)).toBe(magneticMarkdown(section(crystal), structure));
    });

    it("the |m| range and the canonical sign", () => {
      expect(momentRange(structure, cartesian)).toBe(momentRange(structure, crystal));
      expect(momentRange(structure, crystal)).toBe(`${Math.hypot(...c.along).toFixed(2)} µB`);
      const flipped = model("cartesian", c.cartesian.map((v) => -v) as unknown as Vec3);
      expect([globalMomentSign(cartesian, c.cell), globalMomentSign(flipped, c.cell)]).toEqual([globalMomentSign(crystal, c.cell), globalMomentSign(model("crystallographic", c.along.map((v) => -v) as unknown as Vec3), c.cell)]);
    });

    it("the mCIF", () => {
      expect(magneticStructureToMcif(structure, cartesian)).toBe(magneticStructureToMcif(structure, crystal));
    });

    it("interpret_structure: |m|max in µB from either frame (a crystal-axis vector's own norm was taken for it)", () => {
      const say = (magnetic: MagneticModel) => interpretStructure({ structure, magnetic }).findings.find((f) => f.category === "magnetism")!.summary;
      expect(say(cartesian)).toBe(say(crystal));
      expect(say(crystal)).toContain(`|m|max ≈ ${Math.hypot(...c.along).toFixed(2)} µB`);
      // Across two axes: in the hexagonal cell (1, 1, 0) is 1 µB long, not √2; in the monoclinic one (0.5, 0, 0.5) is 0.643 µB, not 0.707.
      const across = model("crystallographic", c.sinAlong);
      const length = Math.hypot(...momentCartesian(c.cell, across.moments[0]!));
      expect(length).toBeCloseTo(c.cell.gamma === 120 ? 1 : Math.sqrt(0.5 + 0.5 * Math.cos(100 * rad)), 12);
      expect(say(across)).toContain(`|m|max ≈ ${length.toFixed(2)} µB`);
      expect(say(model("cartesian", momentCartesian(c.cell, across.moments[0]!)))).toBe(say(across));
    });

    it("the Agent's moment view: components along the crystal axes and |m|", () => {
      const [a, b] = [momentViews(structure, crystal)[0]!, momentViews(structure, cartesian)[0]!];
      expect(a.components).toEqual(c.along);
      b.components.forEach((v, i) => expect(v).toBeCloseTo(c.along[i]!, 12));
      expect(b.muB).toBeCloseTo(a.muB, 12);
    });

    it("MCP's summary of a model names a Cartesian moment's frame", () => {
      expect(JSON.stringify(buildView({ magnetic: cartesian }, "#1", 4000))).toContain("(Cartesian)");
      expect(JSON.stringify(buildView({ magnetic: crystal }, "#1", 4000))).not.toContain("Cartesian");
    });

    it("a file's model in Cartesian components given the magnetic group's mode rows: the same rows and moments as along the axes", () => {
      const build = buildMagneticModel(structure, [0, 0, 0], ["Mn"], structure.spaceGroup.operations, { tieSameSite: false });
      const values = Object.fromEntries(build.params.map((p, i) => [p.id, [1.2, -0.7, 0.4][i] ?? 0.3]));
      const along = applyMagneticMoments(build.magnetic, build.bindings, values);
      const inCartesian: MagneticModel = { ...along, moments: along.moments.map((m) => ({ ...m, frame: "cartesian" as const, components: momentCartesian(c.cell, m) })) };
      const [a, b] = [fileMomentRows(structure, along)!, fileMomentRows(structure, inCartesian)!];
      b.params.forEach((p, i) => expect(p.value).toBeCloseTo(a.params[i]!.value, 9));
      b.magnetic.moments.forEach((m, i) => { expect(m.frame).toBe("crystallographic"); m.components.forEach((v, j) => expect(v).toBeCloseTo(a.magnetic.moments[i]!.components[j]!, 9)); });
      // The rows applied onto the Cartesian model rebuild its moments along the axes, and say so: the same moments.
      const applied = applyMagneticMoments(inCartesian, build.bindings, values);
      applied.moments.forEach((m, i) => { expect(m.frame).toBe("crystallographic"); expect(m.components).toEqual(along.moments[i]!.components); });
      // A part no row drives would stay in Cartesian numbers under that label: refused.
      const cosOnly = build.bindings.filter((b) => b.kind !== "momentMode" || (b.momentPart ?? "cos") === "cos");
      const withSin: MagneticModel = { ...inCartesian, moments: inCartesian.moments.map((m) => ({ ...m, sinComponents: [0.1, 0, 0] as Vec3 })) };
      expect(() => applyMagneticMoments(withSin, cosOnly, values)).toThrow("The moment of Mn is in Cartesian components, and the magnetic modes, along the crystal axes, drive only part of it: give the moments along the crystal axes.");
      // Along the axes, the model itself.
      expect(modelAlongAxes(along, c.cell)).toBe(along);
    });
  });
}
