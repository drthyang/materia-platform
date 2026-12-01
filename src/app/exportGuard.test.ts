import { describe, expect, it, vi } from "vitest";
import { exportStoppedText, guardExport, runExport } from "@/app/exportGuard";

describe("exportGuard", () => {
  it("says a refusal in one line, the exporter's message unchanged", () => {
    expect(exportStoppedText(new Error("FullProf export: no symbol"))).toBe("Export stopped: FullProf export: no symbol");
    expect(exportStoppedText("plain")).toBe("Export stopped: plain");
  });

  it("runs the export, reports a throw instead of passing it on", () => {
    const report = vi.fn();
    expect(runExport(() => undefined, report)).toBe(true);
    expect(report).not.toHaveBeenCalled();
    expect(runExport(() => { throw new Error("no"); }, report)).toBe(false);
    expect(report).toHaveBeenCalledWith("Export stopped: no");
    const handler = guardExport(() => { throw new Error("again"); }, report);
    expect(() => handler()).not.toThrow();
    expect(report).toHaveBeenLastCalledWith("Export stopped: again");
  });
});
