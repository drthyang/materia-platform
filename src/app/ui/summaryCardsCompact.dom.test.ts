// @vitest-environment happy-dom
/**
 * The compact strip (SummaryCards compact): one segment per card, each opening
 * its full card over the page; one open at a time, closed by Escape, a click
 * outside or the segment again; closed cards stay mounted, hidden. A missing
 * file keeps its load button in the strip, a card the page marks opens as it
 * is marked (unless another is open), and phones keep the full cards.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { STRIP_PHONE_QUERY, SummaryCards, type SummaryCardData } from "@/app/ui/SummaryCards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

const noop = (): void => undefined;
const loaded = (over: Partial<SummaryCardData> = {}): SummaryCardData[] => [
  { label: "Structure", loadLabel: "Add CIF…", accept: ".cif", onFile: noop, chip: "✓ parsed", title: "Mn3Ga · P 63/m m c", meta: "a 5.42 · c 4.38 Å · 2 sites" },
  {
    label: "Data", loadLabel: "Load data…", accept: ".gsa", onFile: noop, chip: "✓ loaded", title: "Mn₃Ga POWGEN 600 K", meta: "4612 points · TOF (µs) 3391–135207",
    control: createElement("select", { "data-testid": "data-bank" }, createElement("option", null, "bank 1")),
  },
  { label: "Instrument", loadLabel: "Load instrument…", accept: ".instprm", onFile: noop, chip: "✓ loaded", title: "Time-of-flight", meta: "difC 22585.8 · Zero 0.00 µs", ...over },
];

function render(cards: readonly SummaryCardData[], compact = true): HTMLDivElement {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => root!.render(createElement(SummaryCards, { cards, compact })));
  return host;
}

const segment = (el: HTMLElement, card: string): HTMLElement => el.querySelector<HTMLElement>(`.wb-strip-seg[data-agent-card="${card}"]`)!;
const toggle = (el: HTMLElement, card: string): HTMLButtonElement => segment(el, card).querySelector<HTMLButtonElement>(".wb-strip-toggle")!;
const popover = (el: HTMLElement, card: string): HTMLElement => segment(el, card).querySelector<HTMLElement>(".wb-strip-pop")!;
const openCards = (el: HTMLElement): string[] =>
  [...el.querySelectorAll<HTMLElement>(".wb-strip-seg")].filter((s) => !s.querySelector<HTMLElement>(".wb-strip-pop")!.hidden).map((s) => s.dataset["agentCard"]!);
const click = (b: HTMLElement): void => act(() => b.click());
const pointerDown = (target: EventTarget): void => act(() => {
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
});

describe("the compact strip", () => {
  it("shows one segment per card, its title and meta, every card shut but mounted", () => {
    const el = render(loaded());
    expect(el.querySelector("[data-testid=source-strip]")).not.toBeNull();
    expect(el.querySelector(".wb-sources")).toBeNull();
    const segs = [...el.querySelectorAll<HTMLElement>(".wb-strip-seg")];
    expect(segs.map((s) => s.dataset["agentCard"])).toEqual(["structure", "data", "instrument"]);
    expect(segment(el, "data").querySelector(".wb-strip-title")!.textContent).toBe("Mn₃Ga POWGEN 600 K");
    expect(segment(el, "data").querySelector(".wb-strip-meta")!.textContent).toBe("4612 points · TOF (µs) 3391–135207");
    expect(toggle(el, "data").getAttribute("aria-expanded")).toBe("false");
    expect(toggle(el, "data").getAttribute("aria-label")).toBe("Data: Mn₃Ga POWGEN 600 K, 4612 points · TOF (µs) 3391–135207 (✓ loaded)");
    expect(openCards(el)).toEqual([]);
    // The closed card's controls are there for the page's tests and the agent.
    expect(el.querySelector("[data-testid=data-bank]")).not.toBeNull();
    // One element per card name: the segment, not the card inside it.
    expect(el.querySelectorAll('[data-agent-card="data"]')).toHaveLength(1);
    // Loaded: the load buttons are in the cards, none in the strip's line.
    expect([...el.querySelectorAll(".wb-strip-seg > label.wb-load")]).toHaveLength(0);
  });

  it("opens one card at a time, and closes it from its segment", () => {
    const el = render(loaded());
    click(toggle(el, "structure"));
    expect(openCards(el)).toEqual(["structure"]);
    expect(toggle(el, "structure").getAttribute("aria-expanded")).toBe("true");
    expect(toggle(el, "structure").getAttribute("aria-controls")).toBe(popover(el, "structure").id);
    expect(segment(el, "structure").dataset["open"]).toBe("true");
    // The full card, with its load button, is in the open popover.
    expect(popover(el, "structure").textContent).toContain("Add CIF…");
    click(toggle(el, "data"));
    expect(openCards(el)).toEqual(["data"]);
    click(toggle(el, "data"));
    expect(openCards(el)).toEqual([]);
  });

  it("closes on Escape, back on its segment, and on a click outside, not inside", () => {
    const el = render(loaded());
    click(toggle(el, "data"));
    pointerDown(el.querySelector("[data-testid=data-bank]")!);
    expect(openCards(el)).toEqual(["data"]);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(openCards(el)).toEqual([]);
    expect(document.activeElement).toBe(toggle(el, "data"));
    click(toggle(el, "instrument"));
    pointerDown(document.body);
    expect(openCards(el)).toEqual([]);
  });

  it("keeps a missing file's load button in the strip", () => {
    const el = render(loaded({ muted: true, chip: "", title: "No instrument loaded", meta: "Load .instprm / .prm / .irf" }));
    const seg = segment(el, "instrument");
    expect(seg.dataset["muted"]).toBe("true");
    expect(seg.querySelector(".wb-strip-dot")).toBeNull();
    const button = seg.querySelector<HTMLLabelElement>(":scope > label.wb-load")!;
    expect(button.textContent).toBe("Load instrument…");
    expect(button.querySelector("input[type=file]")!.getAttribute("accept")).toBe(".instprm");
  });

  it("shows the status as a dot that reads out the chip, warning tone too", () => {
    const el = render(loaded({ chip: "⚠ default", chipTone: "warn" }));
    const dot = segment(el, "instrument").querySelector<HTMLElement>(".wb-strip-dot")!;
    expect(dot.dataset["tone"]).toBe("warn");
    expect(dot.textContent).toBe("⚠ default");
    expect(segment(el, "data").querySelector<HTMLElement>(".wb-strip-dot")!.dataset["tone"]).toBe("ok");
  });

  it("opens a card as the page marks it, unless the user is in another", () => {
    const el = render(loaded());
    render(loaded({ highlight: true }));
    expect(openCards(el)).toEqual(["instrument"]);
    expect(segment(el, "instrument").dataset["highlight"]).toBe("true");
    // Still marked: it does not open again once shut.
    click(toggle(el, "instrument"));
    render(loaded({ highlight: true, meta: "difC 22586.0" }));
    expect(openCards(el)).toEqual([]);
    // Marked again while the Data card is open: Data stays.
    render(loaded());
    click(toggle(el, "data"));
    render(loaded({ highlight: true }));
    expect(openCards(el)).toEqual(["data"]);
    expect(segment(el, "instrument").dataset["highlight"]).toBe("true");
  });

  it("shows a controls-only card by what it is set to", () => {
    const el = render([...loaded().slice(0, 2), { label: "Data settings", chip: "", title: "", meta: "", compactMeta: "X-ray · CW · λ 0.71073 Å · SHELXL EXTI · WGHT 0 0" }]);
    const seg = segment(el, "data settings");
    expect(seg.querySelector(".wb-strip-title")).toBeNull();
    expect(seg.querySelector(".wb-strip-meta")!.textContent).toBe("X-ray · CW · λ 0.71073 Å · SHELXL EXTI · WGHT 0 0");
  });

  it("keeps the full cards when not compact, and on a phone", () => {
    let el = render(loaded(), false);
    expect(el.querySelector(".wb-sources")).not.toBeNull();
    expect(el.querySelector(".wb-strip")).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    host = null;
    const real = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (q === STRIP_PHONE_QUERY ? { ...real(q), matches: true, addEventListener: noop, removeEventListener: noop } as MediaQueryList : real(q)));
    el = render(loaded());
    expect(el.querySelector(".wb-sources")).not.toBeNull();
    expect(el.querySelector(".wb-strip")).toBeNull();
    expect(el.querySelectorAll('[data-agent-card="data"]')).toHaveLength(1);
  });
});
