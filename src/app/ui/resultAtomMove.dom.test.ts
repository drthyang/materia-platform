// @vitest-environment happy-dom
/**
 * THY-128: the page's result (ParameterPanel's Result section) states a cycle
 * that moved an atom far in one plain line, whether the section is open or
 * not, with the account behind the "?". A result without one has no such line.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LargeAtomMove, RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { ParameterPanel } from "@/app/ui/ParameterPanel";
import { ATOM_MOVE_DETAIL } from "@/core/diagnostics/atomMoveReading";
import { ATOM_MOVE_WARNING } from "@/core/diagnostics/thresholds";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const PARAMS: RefinementParameter[] = [{ id: "x_O1", label: "O1 x", kind: "atomX", value: 0.3, initialValue: 0.12, fixed: false }];

function result(moves?: readonly LargeAtomMove[]): RefinementResult {
  return {
    status: "converged",
    parameters: { x_O1: 0.3 },
    esd: { x_O1: 0.001 },
    agreement: { rFactor: 0.03, rWeighted: 0.04 },
    history: [{ iteration: 1, chiSquared: 10, agreement: { rFactor: 0.03, rWeighted: 0.04 } }],
    diagnostics: { svdZeroCount: 0, singularParameterIds: [], conditionNumber: 10, highCorrelations: [], maxLambda: 1e-3, atBounds: [], maxShiftOverEsd: 0.01, ...(moves ? { largeAtomMoves: moves } : {}) },
  };
}

function render(r: RefinementResult): void {
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  act(() => root!.render(createElement(ParameterPanel, { params: PARAMS, onChange: () => {}, onRefine: () => {}, onReset: () => {}, busy: false, result: r })));
}

const warning = (): HTMLElement | null => host!.querySelector<HTMLElement>('[data-result-warning="atom-move"]');

describe("the result's line for a cycle that moved an atom far", () => {
  it("is absent from a result with no far move", () => {
    render(result());
    expect(host!.querySelector('[data-agent-card="result"]')).not.toBeNull();
    expect(warning()).toBeNull();
  });

  it("is one line on the collapsed result, with a ? for the account", () => {
    render(result([{ cycle: 1, atom: "O1", distance: 2.4132 }]));
    const line = warning()!;
    expect(line.querySelector("span")!.textContent).toBe(`⚠ O1 moved 2.41 Å in cycle 1: more than ${ATOM_MOVE_WARNING} Å in one cycle.`);
    expect(line.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe(ATOM_MOVE_DETAIL);
    // The section is collapsed: no cycle table yet, and the line is there all the same.
    expect(host!.querySelector('[data-agent-card="result"] table')).toBeNull();
  });
});
