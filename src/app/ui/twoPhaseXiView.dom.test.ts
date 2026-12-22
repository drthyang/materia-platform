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
import { jointBasisOf, jointXiOf, twoPhaseXiOf, withLocalStructure, withParameter, type PdfPageModel } from "@/app/pdfPage";
import { crossoverPage, fittedDemo, LOCAL_BOX } from "@/testSupport/twoPhaseXiPage";
import type { PdfJointXi } from "@/core/project/types";
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";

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
    joint: jointXiOf(page), xiRun: null, xiRunBlocked: null, onLoadLocalStructure: () => {}, onFitLocalStructure: () => {}, onRefineJointly: () => {},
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
    const select = el.querySelector("select[aria-label=\"Local model choice\"]") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["1.50–6.50 Å · Rw 8.0 %", "2.50–7.50 Å · Rw 8.0 %", "Local structure…"]);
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
    const select = el.querySelector("select[aria-label=\"Local model choice\"]") as HTMLSelectElement;
    act(() => {
      select.value = "1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onPlanChange).toHaveBeenCalledWith({ xiLocal: { direction: "up", window: 1 }, xiLocalSource: "box" });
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

  it("offers a loaded local structure beside the boxes, with Fit local structure, Refine jointly and the hold/free choice", () => {
    const { page, local } = crossoverPage();
    const loaded = withLocalStructure(page, page.loaded, "GaTa4Se8 local");
    const ls = loaded.localStructure!;
    const m: PdfPageModel = { ...loaded, localStructure: { ...ls, parameters: ls.parameters.map((p) => ({ ...p, value: local[p.id] ?? p.value })), window: LOCAL_BOX, rw: 0.123 } };
    const onPlanChange = vi.fn();
    const onRefineJointly = vi.fn();
    const el = render(m, { onPlanChange, onRefineJointly });
    const select = el.querySelector("select[aria-label=\"Local model choice\"]") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["1.50–6.50 Å · Rw 8.0 %", "2.50–7.50 Å · Rw 8.0 %", "GaTa4Se8 local", "Local structure…"]);
    expect(select.value).toBe("structure");
    expect(el.textContent).toMatch(/fitted 1\.50–6\.50 Å · Rw 12\.3 %/);
    expect(button(el, "Fit local structure")).toBeDefined();
    act(() => button(el, "Refine jointly")!.click());
    expect(onRefineJointly).toHaveBeenCalledTimes(1);
    // Free is the default; hold is the other choice.
    act(() => button(el, "hold")!.click());
    expect(onPlanChange).toHaveBeenCalledWith({ xiJointRows: "hold" });
    act(() => {
      select.value = "0";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onPlanChange).toHaveBeenCalledWith({ xiLocal: { direction: "up", window: 0 }, xiLocalSource: "box" });
  });

  it("shows the joint ξ and d beside the two-step ones, and says when they are from an earlier fit", () => {
    const { page } = crossoverPage();
    const fit = (form: "exp" | "sphere", length: number): JointTwoPhaseFit => ({
      form, length, determined: true, esd: 0.2, esdUnscaled: 0.1, interval: { lo: length - 0.2, hi: length + 0.2 }, interval95: { lo: length - 0.392, hi: length + 0.392 },
      amplitude: 0.9, amplitudeEsd: 0.01, scale: 1, rw: 0.05, status: "converged", iterations: 7, average: {}, points: 100, independent: 40, warnings: [],
    });
    const jointXi: PdfJointXi = {
      localRows: "free", range: { min: page.fitRange.min, max: page.fitRange.max }, local: { direction: "up", window: 0 },
      basis: jointBasisOf(page)!, exp: fit("exp", 6.1), sphere: fit("sphere", 16.2),
    };
    const m: PdfPageModel = { ...page, jointXi };
    const text = render(m).textContent ?? "";
    expect(text).toMatch(/two-step ξ = 6(\.\d+)? Å \(/);
    expect(text).toMatch(/joint ξ = 6\.1 Å \(5\.9–6\.3\)/);
    expect(text).toMatch(/d = 16\.2 Å \(16–16\.4\) · spheres/);
    expect(text).toMatch(/local rows free/);
    expect(text).not.toMatch(/from an earlier fit/);
    act(() => root?.unmount());
    host?.remove();
    const scale = page.params.find((p) => p.kind === "pdfScale")!;
    const moved = withParameter(m, scale.id, { value: scale.value * 1.1 });
    expect(render(moved, { joint: jointXiOf(moved) }).textContent).toMatch(/from an earlier fit/);
  });

  it("says when the joint length is not determined, with no stale interval, and lists the fit's warnings", () => {
    const { page } = crossoverPage();
    const undetermined: JointTwoPhaseFit = {
      form: "exp", length: 2.4, determined: false, esd: NaN, esdUnscaled: NaN, interval: { lo: NaN, hi: NaN }, interval95: { lo: NaN, hi: NaN },
      amplitude: 1.8, amplitudeEsd: NaN, scale: 1, rw: 0.07, status: "converged", iterations: 9, average: {}, points: 100, independent: 40,
      warnings: ["The data do not determine the length ξ or the amplitude a: the fit holds them in a direction it cannot resolve (the crossover vanishes over the window). ξ is not determined."],
    };
    const sphere: JointTwoPhaseFit = { ...undetermined, form: "sphere", length: 7, determined: true, esd: 0.3, interval: { lo: 6.7, hi: 7.3 }, interval95: { lo: 6.4, hi: 7.6 }, warnings: ["The joint fit depends on its start: from 6 and 12 Å it ended at 7 and 9 Å (the lower Rw is kept). The local model may match the data poorly; read ξ with care."] };
    // JSON turns NaN into null: a reopened project's result reads the same.
    const jointXi = JSON.parse(JSON.stringify({ localRows: "hold", range: { min: page.fitRange.min, max: page.fitRange.max }, local: { direction: "up", window: 0 }, basis: jointBasisOf(page)!, exp: undefined, sphere })) as PdfJointXi;
    const m: PdfPageModel = { ...page, jointXi: { ...jointXi, exp: undetermined } };
    const el = render(m);
    const text = el.textContent ?? "";
    expect(text).toMatch(/joint ξ = 2\.4 Å, not determined/);
    expect(text).not.toMatch(/joint ξ = 2\.4 Å \(/);
    expect(text).toMatch(/d = 7 Å \(6\.7–7\.3\) · spheres/);
    const items = [...el.querySelectorAll("ul[aria-label=\"Joint fit warnings\"] li")].map((li) => li.textContent);
    expect(items).toEqual([`ξ: ${undetermined.warnings[0]}`, `d: ${sphere.warnings[0]}`]);
    const reopened = { ...m, jointXi: JSON.parse(JSON.stringify(m.jointXi)) as PdfJointXi };
    act(() => root?.unmount());
    host?.remove();
    expect(render(reopened).textContent).toMatch(/joint ξ = 2\.4 Å, not determined/);
  });

  it("shows the caution with ξ, and Δχ² between the forms in the two-step row and the joint row", () => {
    const { page } = crossoverPage();
    const fit = (form: "exp" | "sphere", length: number, rw: number): JointTwoPhaseFit => ({
      form, length, determined: true, esd: 0.2, esdUnscaled: 0.1, interval: { lo: length - 0.2, hi: length + 0.2 }, interval95: { lo: length - 0.392, hi: length + 0.392 },
      amplitude: 0.9, amplitudeEsd: 0.01, scale: 1, rw, status: "converged", iterations: 7, average: {}, points: 100, independent: 40, warnings: [],
    });
    // No joint fit yet: the caution and the two-step Δχ².
    const el = render(page);
    const caution = el.querySelector("[aria-label=\"ξ caution\"]")!;
    expect(caution.textContent).toMatch(/^ξ assumes a crossover form; it is not a domain or twin size\./);
    expect(caution.getAttribute("title")).toMatch(/Δχ² between the forms fitted, sphere − exp/);
    expect((el.textContent ?? "").match(/Δχ² [+−]\d+\.\d sphere − exp/g)).toHaveLength(1);
    act(() => root?.unmount());
    host?.remove();
    // With one: its own Δχ² in its row. (0.06² − 0.05²)/0.05² × (100 − 2) × 0.4 = 17.2.
    const jointXi: PdfJointXi = {
      localRows: "free", range: { min: page.fitRange.min, max: page.fitRange.max }, local: { direction: "up", window: 0 },
      basis: jointBasisOf(page)!, exp: fit("exp", 6.1, 0.05), sphere: fit("sphere", 16.2, 0.06),
    };
    const text = render({ ...page, jointXi }).textContent ?? "";
    expect(text).toMatch(/local rows free · Δχ² \+17\.2 sphere − exp/);
    expect(text.match(/sphere − exp/g)).toHaveLength(2);
    act(() => root?.unmount());
    host?.remove();
    // Before a fit there is no ξ, and no caution.
    expect(render({ ...page, result: null }).querySelector("[aria-label=\"ξ caution\"]")).toBeNull();
  });

  it("lists the joint warnings and the cautions in one block that scrolls past two lines, and cuts a long local name with the full name in the tooltip", () => {
    const { page, local } = crossoverPage();
    const name = "GaTa4Se8_P4mm_local_structure_from_the_subgroup_search_v3.cif";
    const loaded = withLocalStructure(page, page.loaded, name);
    const ls = loaded.localStructure!;
    const m: PdfPageModel = { ...loaded, localStructure: { ...ls, parameters: ls.parameters.map((p) => ({ ...p, value: local[p.id] ?? p.value })), window: LOCAL_BOX } };
    const fit = (form: "exp" | "sphere", length: number, warnings: string[]): JointTwoPhaseFit => ({
      form, length, determined: true, esd: 0.2, esdUnscaled: 0.1, interval: { lo: length - 0.2, hi: length + 0.2 }, interval95: { lo: length - 0.392, hi: length + 0.392 },
      amplitude: 0.9, amplitudeEsd: 0.01, scale: 1, rw: 0.05, status: "converged", iterations: 7, average: {}, points: 100, independent: 40, warnings,
    });
    const jointXi: PdfJointXi = {
      localRows: "free", range: { min: m.fitRange.min, max: m.fitRange.max }, local: { source: "structure" },
      basis: jointBasisOf(m)!, exp: fit("exp", 6.1, ["first", "second"]), sphere: fit("sphere", 16.2, ["third", "fourth"]),
    };
    const el = render({ ...m, jointXi });
    const list = el.querySelector("ul[aria-label=\"Joint fit warnings\"]") as HTMLUListElement;
    expect(list.querySelectorAll("li")).toHaveLength(4);
    // One block for the joint warnings and the two-step cautions: it may shrink to two lines, then scrolls (the
    // plot keeps its 160 px); reachable by keyboard.
    const block = list.parentElement as HTMLDivElement;
    expect(block.className).toBe("wb-xi-cautions");
    expect(block.querySelectorAll("ul")).toHaveLength(el.querySelectorAll("ul").length);
    expect(block.style.overflowY).toBe("auto");
    expect(block.style.minHeight).toBe("2.9em");
    expect(block.style.flex.replace(/\s+/g, " ")).toMatch(/^0 1 auto$/);
    expect(block.tabIndex).toBe(0);
    const plot = el.querySelector(".wb-boxcar-plot") as HTMLDivElement;
    expect(plot.style.minHeight).toBe("160px");
    const select = el.querySelector("select[aria-label=\"Local model choice\"]") as HTMLSelectElement;
    expect(select.title).toBe(name);
    expect(select.style.textOverflow).toBe("ellipsis");
    expect(select.style.maxWidth).toBe("100%");
    expect(select.style.minWidth).toMatch(/^0(px)?$/);
    // A box chosen: no name to give.
    act(() => root?.unmount());
    host?.remove();
    const box = render(page).querySelector("select[aria-label=\"Local model choice\"]") as HTMLSelectElement;
    expect(box.title).toBe("");
  });
});
