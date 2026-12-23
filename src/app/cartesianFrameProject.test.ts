/**
 * Task 008, on projects main (7142aad1) saved: an invented monoclinic crystal
 * (β = 104°) with its moment along the axes (2.1, −0.8, 1.3) µB, and the same
 * project with that moment in Cartesian components, as a project written by
 * hand or by an MCP client holds it (the app builds no Cartesian model). The
 * reports beside them are main's own. Opened now, the first gives main's
 * report byte for byte; the second gives the same report as the first. On
 * main the second read its Cartesian numbers as along the axes, (1.786, −0.800,
 * 1.261) for |m| 2.081 µB, and its mode rows were written into it under the
 * Cartesian label, so its intensities were wrong too (R1 31.35 % for 33.31 %).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SingleCrystalWorkspace } from "@/core/project/types";
import { parseProject } from "@/core/project/io";
import { reportMarkdown } from "@/core/export/reportMarkdown";
import { reportInputOf, singleCrystalPage } from "@/app/singleCrystalPage";

const dir = "src/app/fixtures/cartesianFrame";
const reportOf = (name: string): string => {
  const f = parseProject(readFileSync(`${dir}/${name}.materia.json`, "utf8"));
  const ws = f.workspace as SingleCrystalWorkspace;
  // The fixture's "Report written" date: without it the report takes today's, and the test passes on one day only.
  return reportMarkdown({ ...reportInputOf(singleCrystalPage(f.structures[0]!, ws.dataset, { restore: ws })), date: new Date("2026-12-22T12:00:00Z") });
};

describe("task 008: projects saved by main", () => {
  it("the crystal-axis model: main's report, byte for byte", () => {
    expect(reportOf("crystal-axes")).toBe(readFileSync(`${dir}/crystal-axes.report-main.md`, "utf8"));
  });

  it("the same moment in Cartesian components: the same report as along the axes (main's differed)", () => {
    const main = readFileSync(`${dir}/cartesian.report-main.md`, "utf8");
    expect(main).toContain("| Mn1 | 0.1200 | 0.2300 | 0.3100 | 1.786 | −0.800 | 1.261 | 2.081 |");
    expect(reportOf("cartesian")).toBe(reportOf("crystal-axes"));
    expect(reportOf("cartesian")).toContain("| Mn1 | 0.1200 | 0.2300 | 0.3100 | 2.100 | −0.800 | 1.300 | 2.328 |");
  });
});
