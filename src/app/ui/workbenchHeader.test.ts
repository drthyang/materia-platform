import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryBadge, MemoryPill, WorkbenchHeader } from "@/app/ui/WorkbenchHeader";

/** The header as the shell renders it, with only the props a case names. */
function header(props: Partial<Parameters<typeof WorkbenchHeader>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(WorkbenchHeader, {
      steps: [{ label: "Nuclear" }, { label: "Magnetic" }],
      active: 0,
      onStep: () => undefined,
      version: "v0.0.0",
      exports: [],
      ...props,
    }),
  );
}

/** The header's buttons by accessible name: aria-label when it has one, else its text. */
function buttonNames(html: string): string[] {
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs = "", inner = ""]) => {
    const label = /aria-label="([^"]*)"/.exec(attrs)?.[1];
    return label ?? inner.replace(/<[^>]*>/g, "").trim();
  });
}

describe("the header's Save, Open and Close buttons", () => {
  const all = { onSaveProject: () => undefined, onOpenProject: () => undefined, onCloseProject: () => undefined };

  it("shows Save, Open and Close as buttons of their own, and no Project menu", () => {
    const html = header(all);
    const names = buttonNames(html);
    expect(names).toContain("Save project");
    expect(names).toContain("Open project");
    expect(names).toContain("Close project");
    // Their visible words are the short ones, on the same button class as History / Export.
    expect(html).toMatch(/<button[^>]*class="wb-header-action wb-header-file"[^>]*aria-label="Save project"[^>]*>Save<\/button>/);
    expect(html).toMatch(/<button[^>]*class="wb-header-action wb-header-file"[^>]*aria-label="Open project"[^>]*>Open<\/button>/);
    expect(html).toMatch(/<button[^>]*class="wb-header-action wb-header-file"[^>]*aria-label="Close project"[^>]*>Close<\/button>/);
    // The menu that held only Save and Open is gone: nothing says "Project ▾".
    expect(html).not.toContain("Project ▾");
    expect(names.some((n) => n.startsWith("Project"))).toBe(false);
  });

  it("calls Open what used to be Load", () => {
    const html = header(all);
    expect(buttonNames(html)).not.toContain("Load project");
    expect(html).not.toMatch(/>Load<\/button>/);
  });

  it("has no Demo menu and no demo state, whatever the shell used to pass", () => {
    const html = header(all);
    expect(html).not.toContain("Demos");
    expect(html).not.toContain("Demo ✓");
    expect(html).not.toContain("Exit demo");
    expect(buttonNames(html).some((n) => /demo/i.test(n))).toBe(false);
  });

  it("puts them in the actions row: History, Save, Open, Close, Export", () => {
    const html = header({
      ...all,
      history: { history: null, recordNow: () => undefined, requestStep: () => undefined, goTo: () => undefined, rename: () => undefined },
      exports: [{ label: "Report", onClick: () => undefined }],
    });
    const row = html.slice(html.indexOf("wb-header-actions"));
    const at = (name: string): number => row.indexOf(name);
    expect(at('aria-label="History"')).toBeGreaterThan(-1);
    expect(at('aria-label="History"')).toBeLessThan(at("Save project"));
    expect(at("Save project")).toBeLessThan(at("Open project"));
    expect(at("Open project")).toBeLessThan(at("Close project"));
    expect(at("Close project")).toBeLessThan(at("Export ▾"));
  });

  it("gives each a tooltip that names the file", () => {
    const html = header(all);
    expect(html).toMatch(/title="Save project[^"]*\.materia\.json[^"]*"/);
    expect(html).toMatch(/title="Open project[^"]*\.materia\.json[^"]*"/);
    expect(html).toMatch(/title="Close project[^"]*\.materia\.json[^"]*"/);
  });

  it("opens project files through a hidden picker that accepts .json", () => {
    const html = header({ onOpenProject: () => undefined });
    const input = /<input[^>]*type="file"[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('accept=".materia.json,.json,application/json"');
    // Out of the tab order and the accessibility tree: the Open button is the control.
    expect(input).toContain('tabindex="-1"');
    expect(input).toContain('aria-hidden="true"');
  });

  it("offers Open alone before anything is loaded (no Save or Close without a project)", () => {
    const names = buttonNames(header({ onOpenProject: () => undefined }));
    expect(names).toContain("Open project");
    expect(names).not.toContain("Save project");
    expect(names).not.toContain("Close project");
  });

  it("offers none of them when the shell wires none", () => {
    const names = buttonNames(header());
    expect(names).not.toContain("Save project");
    expect(names).not.toContain("Open project");
    expect(names).not.toContain("Close project");
  });
});

describe("the memory pill", () => {
  const MB = 2 ** 20;
  const GB = 2 ** 30;
  const pill = (reading: Parameters<typeof MemoryPill>[0]["reading"]): string => renderToStaticMarkup(createElement(MemoryPill, { reading }));

  it("shows the figure, a bar for its share of the device's memory, and what it counts in the tooltip", () => {
    const html = pill({ scope: "all", bytes: 368 * MB, page: 22 * MB, workers: 320 * MB, workerCount: 2, device: 16 * GB });
    expect(html).toContain('class="wb-memory-badge"');
    expect(html).toContain(">368 MB<");
    expect(html).toContain("width:max(2px, 2.2%)");
    expect(html).toMatch(/title="Memory in use: 368 MB — the page 22 MB, 2 workers 320 MB/);
    expect(html).not.toContain(">page<");
  });

  it("marks a reading of the page's heap alone", () => {
    expect(pill({ scope: "page", bytes: 32 * MB, device: 16 * GB })).toContain(">page<");
  });

  it("has no bar where the browser reports no device memory", () => {
    expect(pill({ scope: "page", bytes: 32 * MB })).not.toContain("max(2px");
  });

  it("turns red past three quarters of the device's memory", () => {
    expect(pill({ scope: "all", bytes: 13 * GB, device: 16 * GB })).toContain("background:#fdf0ea");
  });

  it("is absent where the browser reports no memory", () => {
    // Node has no performance.memory: the pill renders as Safari and Firefox see it.
    expect(renderToStaticMarkup(createElement(MemoryBadge))).toBe("");
  });

  it("is not in the header, whose build and GPU pills keep their row (it is in the footer's corner)", () => {
    const html = header();
    expect(html).not.toContain("wb-memory-badge");
    const grid = html.slice(html.indexOf("wb-header-pills"));
    expect(grid.indexOf("wb-beta-badge")).toBeGreaterThan(-1);
    expect(grid.indexOf("wb-beta-badge")).toBeLessThan(grid.indexOf("wb-gpu-badge"));
  });

  it("sits under the build pill on a two-column grid, so the two share a width", () => {
    const html = renderToStaticMarkup(createElement("div", null, createElement(WorkbenchHeader, { steps: [], active: 0, onStep: () => undefined, version: "v0", exports: [] })));
    expect(html).toMatch(/class="wb-header-pills" style="display:grid;grid-template-columns:auto auto;[^"]*justify-items:stretch"/);
    // The bar grows into the width the build pill gives it.
    expect(pill({ scope: "all", bytes: MB, device: 16 * GB })).toContain("flex:1 0 24px");
  });
});
