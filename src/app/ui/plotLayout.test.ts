/**
 * The plot's vertical bands (WorkbenchPlot plotLayout): a pattern with
 * reflection ticks keeps its tick band exactly as before; a plot with no tick
 * rows (G(r)) drops it and gives the height to the data, so the difference
 * band is about a fifth of the plot rather than reading as a third.
 */
import { describe, expect, it } from "vitest";
import { formatY, plotLayout } from "@/app/ui/WorkbenchPlot";

describe("the plot's bands", () => {
  it("with tick rows: the layout is the powder plot's, unchanged", () => {
    // A 560px plot reproduces the original 560-unit layout.
    expect(plotLayout(560)).toEqual(plotLayout(560, true));
    const l = plotLayout(560, true);
    expect([l.capY, l.diffA, l.diffY, l.tickMaxBot, l.tickTop, l.base]).toEqual([522, 46, 470, 420, 382, 356]);
  });

  it("without tick rows: the band's 38px go to the data, the difference band stays", () => {
    for (const h of [320, 470, 560, 900]) {
      const ticks = plotLayout(h, true);
      const none = plotLayout(h, false);
      expect(none.tickTop).toBe(none.tickMaxBot);
      expect(none.base - ticks.base).toBe(38);
      expect(none.mainH - ticks.mainH).toBe(38);
      expect([none.diffA, none.diffY, none.capY]).toEqual([ticks.diffA, ticks.diffY, ticks.capY]);
    }
  });

  it("on the PDF page's plot (about 470px at 1600x900) the data take two thirds and the difference band a fifth", () => {
    const h = 470;
    const l = plotLayout(h, false);
    expect(l.mainH / h).toBeGreaterThan(0.6);
    const diffBand = 2 * l.diffA + 10; // the band and its gaps
    expect(diffBand / h).toBeGreaterThan(0.15);
    expect(diffBand / h).toBeLessThan(0.22);
  });

  it("a short plot (a phone on its side) drops its narrower band too", () => {
    const ticks = plotLayout(260, true);
    const none = plotLayout(260, false);
    expect(none.base - ticks.base).toBe(28);
  });
});

describe("the y tick labels", () => {
  it("are as before on an axis from zero", () => {
    expect([0, 20, 40, 100].map((v) => formatY(v, 20))).toEqual(["0", "20", "40", "100"]);
    expect([2000, 4000, 12500].map((v) => formatY(v, 2000))).toEqual(["2k", "4k", "12.5k"]);
    expect([-0.5, 0.5, 1.5].map((v) => formatY(v, 0.5))).toEqual(["-0.5", "0.5", "1.5"]);
  });

  it("tell adjacent ticks apart on data with a large offset", () => {
    // Step 0.5 at 100: one decimal.
    expect([100, 100.5, 101].map((v) => formatY(v, 0.5))).toEqual(["100.0", "100.5", "101.0"]);
    // Step 20 at 50 000: "50k" three times would name three ticks alike.
    expect([50000, 50020, 50040].map((v) => formatY(v, 20))).toEqual(["50000", "50020", "50040"]);
    // A y zoom to a step of 10⁻⁴.
    expect([100.0001, 100.0002].map((v) => formatY(v, 0.0001))).toEqual(["100.0001", "100.0002"]);
  });
});
