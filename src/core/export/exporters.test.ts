import { describe, it, expect } from "vitest";
import { powderPatternCsv } from "@/core/export/exporters";

describe("powderPatternCsv", () => {
  it("writes observed, calculated and signed differences", () => {
    // User guide, CSV export. Observed minus calculated gives 12 − 9.5 = 2.5 and 7 − 8.25 = −1.25.
    const csv = powderPatternCsv({ x: [3, 4], yObs: [12, 7], yCalc: [9.5, 8.25], diff: [2.5, -1.25] });
    const [header, ...rows] = csv.trim().split("\n");
    expect(header).toBe("x,yObs,yCalc,diff");
    expect(rows.map((row) => row.split(",").map(Number))).toEqual([[3, 12, 9.5, 2.5], [4, 7, 8.25, -1.25]]);
  });
});
