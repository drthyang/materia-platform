// @vitest-environment happy-dom
/**
 * The Boxcar tab's Correlation length view in a DOM, on its default reading,
 * the two-phase fit: the reading toggle, the local-model picker naming the
 * scan's boxes, ξ and d with their intervals, the gate, the interval's caption
 * and the projection plot; a pick or a switch to the misfit's decay goes to the
 * plan; and before a scan, the view says what to do instead of a number.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BoxcarPanel, type BoxcarPanelProps } from "@/app/ui/BoxcarPanel";
import { twoPhaseXiOf, type PdfPageModel } from "@/app/pdfPage";
import { crossoverPage, fittedDemo } from "@/testSupport/twoPhaseXiPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(page: PdfPageModel, props: Partial<BoxcarPanelProps> = {}): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const range = { min: page.fitRange.min, max: page.fitRange.max };
  const full: BoxcarPanelProps = {
    run: page.boxcarRun, busy: false, progress: null, onRun: () => {}, onCancel: () => {}, blockedReason: null,
    plan: page.boxcarPlan, planInfo: { count: 9, issue: null, range, scannedMax: 26.5 }, onPlanChange: () => {},
    dataRange: { min: 0, max: 30 }, fitRange: range, onRangeChange: () => {}, onRangeFromFit: () => {},
    start: { rows: [], current: true }, fitRw: 0.1, onStartChange: () => {}, onStartReset: () => {},
    labels: new Map(), onExportCsv: () => {}, onAdoptStep: () => {},
    view: "xi", onViewChange: () => {}, xi: null, xiPlanInfo: { count: 9, issue: null, range, scannedMax: 26.5 }, onExportXiCsv: () => {},
    twoPhase: twoPhaseXiOf(page), onExportTwoPhaseCsv: () => {},
    ...props,
  };
  act(() => root!.render(createElement(BoxcarPanel, full)));
  return host;
}
const button = (el: HTMLElement, label: string): HTMLButtonElement | undefined => [...el.querySelectorAll("button")].find((b) => b.textContent === label);

describe("the Correlation length view's two-phase reading", () => {
  it("shows ξ and d with their intervals, the local box, the gate, the caption and the plot", () => {
    const el = render(crossoverPage().page);
    const text = el.textContent ?? "";
    expect(button(el, "Two-phase fit")).toBeDefined();
    expect(button(el, "Misfit decay")).toBeDefined();
    expect(text).toMatch(/ξ = 6(\.\d+)? Å \(\d+(\.\d+)?–\d+(\.\d+)?\)/);
    expect(text).toMatch(/d = \d+(\.\d+)? Å \(/);
    expect(text).toMatch(/local model explains \d+ % of the misfit in its box/);
    expect(text).toMatch(/Interval: where χ² rises by 1/);
    const select = el.querySelector("select[aria-label=\"Local model's box\"]") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["1.50–6.50 Å · Rw 8.0 %", "2.50–7.50 Å · Rw 8.0 %"]);
    expect(select.value).toBe("0");
    expect(el.querySelector("[aria-label^=\"The residual's share of G_loc − G_avg\"]")).not.toBeNull();
    expect(el.querySelectorAll("circle").length).toBeGreaterThan(3);
    expect(button(el, "Export CSV")).toBeDefined();
  });

  it("defines each length behind its number, and the misfit toggle says the envelope is in its model", () => {
    const el = render(crossoverPage().page);
    const titled = [...el.querySelectorAll("[title]")].map((n) => n.getAttribute("title") ?? "");
    expect(titled.find((t) => t.startsWith("ξ: the 1/e length of γ(r) = exp(−r/ξ)"))).toMatch(/Not the same length as the misfit decay's ξ or a threshold read off a refined parameter/);
    expect(titled.find((t) => t.startsWith("d: the diameter of spherical regions"))).toMatch(/a sphere of d = 8ξ\/3 has the same ∫γ dr as exp\(−r\/ξ\)/);
    const misfit = button(el, "Misfit decay")!.getAttribute("title")!;
    expect(misfit).not.toMatch(/envelope included/);
    expect(misfit).toMatch(/the fit's Q_damp envelope E\(r\) inside the model .* ξ is the misfit's 1\/e decay length/);
  });

  it("puts a picked box and a switch of reading on the plan", () => {
    const onPlanChange = vi.fn();
    const el = render(crossoverPage().page, { onPlanChange });
    const select = el.querySelector("select[aria-label=\"Local model's box\"]") as HTMLSelectElement;
    act(() => {
      select.value = "1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onPlanChange).toHaveBeenCalledWith({ xiLocal: { direction: "up", window: 1 } });
    act(() => button(el, "Misfit decay")!.click());
    expect(onPlanChange).toHaveBeenCalledWith({ xiMethod: "misfit" });
  });

  it("before a scan says to run one, with no number and no plot", () => {
    const el = render(fittedDemo());
    const text = el.textContent ?? "";
    expect(text).toMatch(/Refine per box first/);
    expect(text).toMatch(/No scan yet — run Refine per box/);
    expect(text).not.toMatch(/ξ = /);
    expect(el.querySelector("[aria-label^=\"The residual's share\"]")).toBeNull();
  });
});
