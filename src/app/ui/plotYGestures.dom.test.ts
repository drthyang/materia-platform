// @vitest-environment happy-dom
/**
 * The y gestures of the interactive plots (usePlotInteraction) in a DOM: on the
 * y axis, left of the frame, a wheel zooms y about the value under the pointer,
 * a drag moves it and a double-click returns it to automatic; Alt + wheel
 * zooms y from the data area; Shift + ↑ / ↓ zoom it from the keyboard. None of
 * them moves the x window, the x gestures do not move y, and a plot that gives
 * no y range keeps the x-only behaviour everywhere.
 *
 * The harness is a bare SVG of 400 × 300 px whose user units are its client
 * pixels: the frame spans x 50–390 and y 10–250, x runs 0–100 and the
 * automatic y range is 100–102 (data on an offset), so every expected value
 * below is plain arithmetic.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePlotInteraction } from "@/app/ui/usePlotInteraction";
import type { YRange } from "@/visualization/plotView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const D = { min: 0, max: 100 };
const G = { boxW: 400, x0: 50, x1: 390, yTop: 10, yBottom: 250 };
const AUTO: YRange = { lo: 100, hi: 102 };
/** Data y per pixel of the frame at the automatic range. */
const PER_PX = (AUTO.hi - AUTO.lo) / (G.yBottom - G.yTop);

function Harness({ y = true }: { y?: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const shown = useRef<YRange>(AUTO);
  const ix = usePlotInteraction({
    svgRef,
    domain: D,
    minSpan: 1,
    geometry: G,
    yAt: (uy) => shown.current.lo + ((G.yBottom - uy) / (G.yBottom - G.yTop)) * (shown.current.hi - shown.current.lo),
    ...(y ? { yRange: () => shown.current, yFull: AUTO } : {}),
  });
  shown.current = ix.yLock ?? AUTO;
  return createElement("svg", {
    ref: svgRef, tabIndex: 0, ...ix.handlers,
    "data-ylo": shown.current.lo, "data-yhi": shown.current.hi, "data-ylock": ix.yLock ? 1 : 0,
    "data-vmin": ix.view.min, "data-vmax": ix.view.max, "data-over": ix.overYAxis ? 1 : 0,
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

function mount(y = true): SVGSVGElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness, { y })));
  const svg = host.querySelector("svg") as SVGSVGElement;
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return svg;
}

/** Run `fn`, then let the hook's coalesced update (one animation frame) land. */
async function frame(fn: () => void): Promise<void> {
  await act(async () => {
    fn();
    await new Promise((r) => setTimeout(r, 40));
  });
}
const read = (svg: SVGSVGElement) => ({
  ylo: Number(svg.dataset.ylo), yhi: Number(svg.dataset.yhi), locked: svg.dataset.ylock === "1",
  vmin: Number(svg.dataset.vmin), vmax: Number(svg.dataset.vmax), over: svg.dataset.over === "1",
});
const wheel = (svg: SVGSVGElement, x: number, y: number, deltaY: number, keys: { ctrlKey?: boolean; altKey?: boolean } = {}): WheelEvent => {
  const e = new WheelEvent("wheel", { clientX: x, clientY: y, deltaY, bubbles: true, cancelable: true, ...keys });
  // happy-dom's WheelEvent drops the mouse fields of its init: set them as a browser does.
  const fields = { clientX: x, clientY: y, ctrlKey: !!keys.ctrlKey, altKey: !!keys.altKey, metaKey: false, shiftKey: false };
  for (const [k, v] of Object.entries(fields)) Object.defineProperty(e, k, { value: v, configurable: true });
  svg.dispatchEvent(e);
  return e;
};
const pointer = (svg: SVGSVGElement, type: string, x: number, y: number, pointerType = "mouse"): void => {
  svg.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType, button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true, isPrimary: true }));
};
/** The data y under a client y at the automatic range. */
const valueAt = (y: number): number => AUTO.lo + (G.yBottom - y) * PER_PX;

const AXIS_X = 20; // left of the frame (x0 = 50)
const DATA_X = 220; // the middle of the frame: x = 50

describe("the y gestures of a plot", () => {
  it("a wheel on the y axis zooms y about the value under the pointer and leaves x alone", async () => {
    const svg = mount();
    // One notch in (Δ = −100) is the capped step e^−0.3; the pointer is at y = 101.
    await frame(() => wheel(svg, AXIS_X, 130, -100));
    const s = read(svg);
    const k = Math.exp(-0.3);
    expect(valueAt(130)).toBeCloseTo(101, 12);
    expect(s.locked).toBe(true);
    expect(s.ylo).toBeCloseTo(101 - k, 12);
    expect(s.yhi).toBeCloseTo(101 + k, 12);
    expect([s.vmin, s.vmax]).toEqual([0, 100]);
    // Off centre: the value at a quarter of the frame's height keeps that place.
    await frame(() => svg.dispatchEvent(new MouseEvent("dblclick", { clientX: AXIS_X, clientY: 130, bubbles: true })));
    await frame(() => wheel(svg, AXIS_X, 190, -100));
    const t = read(svg);
    expect((valueAt(190) - t.ylo) / (t.yhi - t.ylo)).toBeCloseTo(0.25, 12);
    expect(t.yhi - t.ylo).toBeCloseTo(2 * k, 12);
  });

  it("two wheel events in one frame both count", async () => {
    const svg = mount();
    await frame(() => { wheel(svg, AXIS_X, 130, -100); wheel(svg, AXIS_X, 130, -100); });
    const s = read(svg);
    expect(s.yhi - s.ylo).toBeCloseTo(2 * Math.exp(-0.6), 12);
  });

  it("the same wheel in the data area zooms x, not y; with Alt it zooms y, not x", async () => {
    const svg = mount();
    await frame(() => wheel(svg, DATA_X, 130, -100));
    let s = read(svg);
    expect(s.locked).toBe(false);
    expect(s.vmax - s.vmin).toBeCloseTo(100 * Math.exp(-0.3), 9);
    const x = [s.vmin, s.vmax];
    const e = { ev: null as WheelEvent | null };
    await frame(() => { e.ev = wheel(svg, DATA_X, 130, -100, { altKey: true }); });
    s = read(svg);
    expect(e.ev!.defaultPrevented).toBe(true);
    expect(s.locked).toBe(true);
    expect(s.yhi - s.ylo).toBeCloseTo(2 * Math.exp(-0.3), 12);
    expect((101 - s.ylo) / (s.yhi - s.ylo)).toBeCloseTo(0.5, 12);
    expect([s.vmin, s.vmax]).toEqual(x);
  });

  it("a drag on the y axis moves y with the pointer: the value pressed stays under it", async () => {
    const svg = mount();
    pointer(svg, "pointerdown", AXIS_X, 130);
    await frame(() => { pointer(svg, "pointermove", AXIS_X, 150); pointer(svg, "pointermove", AXIS_X, 190); });
    pointer(svg, "pointerup", AXIS_X, 190);
    await frame(() => {});
    const s = read(svg);
    // 60 px down at 2 / 240 per px: the range moves up by 0.5, its span held.
    expect(s.locked).toBe(true);
    expect(s.ylo).toBeCloseTo(100.5, 12);
    expect(s.yhi).toBeCloseTo(102.5, 12);
    expect([s.vmin, s.vmax]).toEqual([0, 100]);
    // The value pressed (101) is now at the pointer's new place, y = 190.
    expect(s.ylo + ((G.yBottom - 190) / (G.yBottom - G.yTop)) * (s.yhi - s.ylo)).toBeCloseTo(101, 12);
  });

  it("a drag in the data area still pans x and leaves y automatic", async () => {
    const svg = mount();
    await frame(() => wheel(svg, DATA_X, 130, -100)); // zoom in so there is room to pan
    const before = read(svg);
    pointer(svg, "pointerdown", DATA_X, 130);
    await frame(() => { pointer(svg, "pointermove", DATA_X - 34, 160); });
    pointer(svg, "pointerup", DATA_X - 34, 160);
    await frame(() => {});
    const s = read(svg);
    expect(s.locked).toBe(false);
    // 34 px of a 340 px frame is a tenth of the window.
    expect(s.vmin - before.vmin).toBeCloseTo(0.1 * (before.vmax - before.vmin), 9);
  });

  it("a double-click on the y axis returns y to automatic and keeps the x zoom; elsewhere it resets both", async () => {
    const svg = mount();
    await frame(() => wheel(svg, DATA_X, 130, -100));
    await frame(() => wheel(svg, AXIS_X, 130, -100));
    const zoomed = read(svg);
    expect(zoomed.locked).toBe(true);
    await frame(() => svg.dispatchEvent(new MouseEvent("dblclick", { clientX: AXIS_X, clientY: 130, bubbles: true })));
    let s = read(svg);
    expect(s.locked).toBe(false);
    expect([s.ylo, s.yhi]).toEqual([100, 102]);
    expect([s.vmin, s.vmax]).toEqual([zoomed.vmin, zoomed.vmax]);
    await frame(() => wheel(svg, AXIS_X, 130, -100));
    await frame(() => svg.dispatchEvent(new MouseEvent("dblclick", { clientX: DATA_X, clientY: 130, bubbles: true })));
    s = read(svg);
    expect(s.locked).toBe(false);
    expect([s.vmin, s.vmax]).toEqual([0, 100]);
  });

  it("Shift + ↑ and ↓ zoom y about the floor of data on an offset; plain ↑ is left to the page", async () => {
    const svg = mount();
    const key = (k: string, shiftKey: boolean): KeyboardEvent => {
      const e = new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true });
      svg.dispatchEvent(e);
      return e;
    };
    const plain = { ev: null as KeyboardEvent | null };
    await frame(() => { plain.ev = key("ArrowUp", false); });
    expect(plain.ev!.defaultPrevented).toBe(false);
    expect(read(svg).locked).toBe(false);
    await frame(() => key("ArrowUp", true));
    let s = read(svg);
    expect(s.ylo).toBeCloseTo(100, 12);
    expect(s.yhi).toBeCloseTo(100 + 2 / 1.5, 12);
    await frame(() => key("ArrowDown", true));
    s = read(svg);
    expect(s.ylo).toBeCloseTo(100, 12);
    expect(s.yhi).toBeCloseTo(102, 12);
  });

  it("a y zoom stops four spans of the data beyond either end", async () => {
    const svg = mount();
    for (let i = 0; i < 12; i++) await frame(() => wheel(svg, AXIS_X, 130, 100));
    const s = read(svg);
    expect(s.ylo).toBeCloseTo(92, 9);
    expect(s.yhi).toBeCloseTo(110, 9);
  });

  it("the pointer on the y axis is reported, for the plot's up-down cursor", async () => {
    const svg = mount();
    await frame(() => pointer(svg, "pointermove", AXIS_X, 130));
    expect(read(svg).over).toBe(true);
    await frame(() => pointer(svg, "pointermove", DATA_X, 130));
    expect(read(svg).over).toBe(false);
    // Beside the bands under the frame (ticks, difference) it is not the y axis.
    await frame(() => pointer(svg, "pointermove", AXIS_X, 280));
    expect(read(svg).over).toBe(false);
  });

  it("a finger on the y axis does not drag y (a vertical swipe is the page's scroll)", async () => {
    const svg = mount();
    pointer(svg, "pointerdown", AXIS_X, 130, "touch");
    await frame(() => { pointer(svg, "pointermove", AXIS_X, 190, "touch"); });
    pointer(svg, "pointerup", AXIS_X, 190, "touch");
    await frame(() => {});
    expect(read(svg).locked).toBe(false);
  });

  it("a plot that gives no y range keeps the x gestures on the y axis too", async () => {
    const svg = mount(false);
    await frame(() => wheel(svg, AXIS_X, 130, -100));
    let s = read(svg);
    expect(s.locked).toBe(false);
    expect(s.vmax - s.vmin).toBeCloseTo(100 * Math.exp(-0.3), 9);
    await frame(() => wheel(svg, DATA_X, 130, -100, { altKey: true }));
    s = read(svg);
    expect(s.locked).toBe(false);
    expect(s.vmax - s.vmin).toBeCloseTo(100 * Math.exp(-0.6), 9);
    await frame(() => pointer(svg, "pointermove", AXIS_X, 130));
    expect(read(svg).over).toBe(false);
  });
});
