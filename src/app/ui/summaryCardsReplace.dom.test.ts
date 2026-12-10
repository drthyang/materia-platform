// @vitest-environment happy-dom
/**
 * The Structure card's "Replace CIF…" in a DOM: a second file button left of
 * "Add CIF…", reading the same file types, that hands the chosen file to its
 * own handler (not the load button's). A card without one shows no such button.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SummaryCards, type SummaryCardData } from "@/app/ui/SummaryCards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(card: SummaryCardData): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(SummaryCards, { cards: [card] })));
  return host;
}

/** The file buttons of the card, left to right: their label text and their input. */
function fileButtons(el: HTMLElement): { text: string; title: string | null; input: HTMLInputElement }[] {
  return [...el.querySelectorAll("label.wb-load")].map((l) => ({
    text: l.textContent ?? "",
    title: l.getAttribute("title"),
    input: l.querySelector("input[type=file]") as HTMLInputElement,
  }));
}

function choose(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const base: SummaryCardData = { label: "Structure", loadLabel: "Add CIF…", accept: ".cif,.mcif", onFile: () => undefined, chip: "✓ parsed", title: "x", meta: "" };

describe("Structure card: Replace CIF…", () => {
  it("sits left of Add CIF…, reads the same file types and calls its own handler", () => {
    const onAdd = vi.fn();
    const onReplace = vi.fn();
    const el = render({ ...base, onFile: onAdd, secondaryLoad: { label: "Replace CIF…", title: "Replace the loaded structure", onFile: onReplace } });
    const buttons = fileButtons(el);
    expect(buttons.map((b) => b.text)).toEqual(["Replace CIF…", "Add CIF…"]);
    expect(buttons[0]!.title).toBe("Replace the loaded structure");
    expect(buttons[0]!.input.accept).toBe(".cif,.mcif");
    const file = new File(["data_x"], "other.cif");
    choose(buttons[0]!.input, file);
    expect(onReplace).toHaveBeenCalledWith(file);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("is absent from a card that does not offer it", () => {
    const el = render(base);
    expect(fileButtons(el).map((b) => b.text)).toEqual(["Add CIF…"]);
  });
});
