// @vitest-environment happy-dom
/**
 * The B-at-0 notice's Apply all, in the whole app: the bundled GaTa₄Se₈
 * NOMAD demo with its ADPs freed and refined, the fit leaving B(Ga1) and
 * B(Se2) on their lower bound. Apply all takes each one's first option —
 * B(Ga1) held at its starting 0.667 Å² (its only option, an alternative),
 * B(Se2) tied to B(Se1) (preferred) — leaving each row as its own Apply
 * does, in one History step: one Back (the header's) restores both rows. (One
 * Apply drops the fit, and the other B's options with it, so each is clicked
 * from the fit for the comparison.) The fit itself is a stub returning those
 * values (a real one need not land on the bound); everything else is the
 * app's own.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { RefinementResult } from "@/core/refinement/types";
import { ComputeClient } from "@/workers/computeClient";
import { App } from "@/app/App";

vi.setConfig({ testTimeout: 120_000 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The plot measures its box; happy-dom has no layout.
globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof ResizeObserver;

/** What the stubbed fit leaves: B(Ga1) and B(Se2) on 0, B(Se1) and B(Ta1) refined sensibly. */
const REFINED: Readonly<Record<string, number>> = { B_Ga1: 0, B_Ta1: 0.35, B_Se1: 1.05, B_Se2: 0 };
const ESD: Readonly<Record<string, number>> = { B_Ta1: 0.03, B_Se1: 0.05 };

type Request = Parameters<ComputeClient["refinePowderParallel"]>[0];
function stubFit(req: Request): RefinementResult {
  const free = req.parameters.filter((p) => !p.fixed && !p.expression);
  const parameters = Object.fromEntries(free.map((p) => [p.id, REFINED[p.id] ?? p.value]));
  const esd = Object.fromEntries(free.map((p) => [p.id, ESD[p.id] ?? Math.max(1e-6, 0.001 * Math.abs(p.value))]));
  return {
    status: "converged",
    parameters,
    esd,
    agreement: { rFactor: 0.02, rWeighted: 0.025, rExpected: 0.02, goodnessOfFit: 1.25 },
    history: [],
    diagnostics: {
      svdZeroCount: 0, singularParameterIds: [], conditionNumber: 10, highCorrelations: [], maxLambda: 1e-3, maxShiftOverEsd: 0.01,
      atBounds: [{ parameterId: "B_Ga1", bound: "min", value: 0 }, { parameterId: "B_Se2", bound: "min", value: 0 }],
    },
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const buttons = (): HTMLButtonElement[] => [...(host?.querySelectorAll("button") ?? [])];
const ids = (sel: string, attr: string): string[] => [...(host?.querySelectorAll(`[${attr}]`) ?? [])].filter((e) => e.matches(sel)).map((e) => e.getAttribute(attr)!);
/** Let the app's own timers run (a step is recorded a tick after its change renders; the demo loads by a dynamic import). */
async function settle(until: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  if (!until()) throw new Error(`timed out waiting for ${what}`);
  await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
}
async function click(b: HTMLElement | undefined, what: string): Promise<void> {
  if (!b) throw new Error(`no ${what}`);
  await act(async () => b.click());
}

describe("the B-at-0 notice's Apply all", () => {
  it("on GaTa₄Se₈, applies B(Ga1)'s and B(Se2)'s first options as one History step; one Back restores both", async () => {
    // The shell offline: its Copilot panel looks for a local model server on mount.
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
    const fit = vi.spyOn(ComputeClient.prototype, "refinePowderParallel").mockImplementation(async (req) => stubFit(req));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(App)));
    await click(buttons().find((b) => (b.textContent ?? "").includes("GaTa₄Se₈ neutron TOF")), "NOMAD demo card");
    await settle(() => buttons().some((b) => b.textContent?.trim() === "Refine"), "the demo");

    // Free the ADPs (the group's "all" box) and refine.
    const adps = [...host.querySelectorAll(".wb-param-group")].find((g) => (g.textContent ?? "").includes("ADPs (thermal)"));
    const all = adps?.querySelector<HTMLInputElement>("input[type=checkbox]");
    await click(all ?? undefined, "ADP group's all box");
    await click(buttons().find((b) => b.textContent?.trim() === "Refine"), "Refine");
    await settle(() => ids("[data-proposal]", "data-proposal").length === 2, "the notice");
    expect(fit).toHaveBeenCalledTimes(1);

    const notice = (): Element => host!.querySelector("[data-agent-card=parameters]")!;
    const optionsOf = (id: string): string[] => [...notice().querySelectorAll(`[data-proposal="${id}"] [data-option]`)].map((o) => o.textContent ?? "");
    expect(optionsOf("B_Ga1")).toEqual(["1 · alternativeHold at 0.667 Å² (starting value)?Apply"]);
    expect(optionsOf("B_Se2")).toEqual(["1 · preferredTie to B(Se1) = 1.05(5) Å² (same element)?Apply", "2 · alternativeHold at 0.433 Å² (starting value)?Apply"]);
    // One Apply all, in the panel's own button style, its tooltip naming the option it takes for each.
    const applyAll = host.querySelector<HTMLButtonElement>("[data-testid=zero-adp-apply-all]")!;
    expect(applyAll.textContent).toBe("Apply all");
    expect(applyAll.getAttribute("style")).toBe(notice().querySelector<HTMLButtonElement>("[data-option] button")!.getAttribute("style"));
    expect(applyAll.title.split("\n")).toEqual([
      "Apply each B's preferred option, or its option 1 where none is preferred — one History step: Back undoes all of it.",
      "B(Ga1): 1 · alternative — Hold at 0.667 Å² (starting value)",
      "B(Se2): 1 · preferred — Tie to B(Se1) = 1.05(5) Å² (same element)",
    ]);

    // The ADP rows as the parameter list shows them: value and state.
    const adpGroup = (): Element => [...host!.querySelectorAll(".wb-param-group")].find((g) => (g.textContent ?? "").includes("ADPs (thermal)"))!;
    await click(adpGroup() as HTMLElement, "ADP group header");
    const adpRows = (): string[] => [...adpGroup().parentElement!.querySelectorAll<HTMLElement>("div[title]")]
      .filter((r) => r.querySelector("input:not([type=checkbox])"))
      .map((r) => `${r.title} | ${r.querySelector("input")!.value} | ${r.lastElementChild!.textContent}`);
    const states = (rows: readonly string[]): string[] => rows.map((r) => r.replace(/ \| [^|]* \| /, " "));
    const refined = adpRows();
    expect(states(refined)).toEqual(["Ga1 B ● free", "Ta1 B ● free", "Se1 B ● free", "Se2 B ● free"]);
    const fixes = (): string[] => [...notice().querySelectorAll("[data-fix]")].map((f) => f.textContent ?? "");
    const steps = (): number => Number(/History: (\d+) step/.exec(host!.querySelector<HTMLButtonElement>("[aria-label=History]")!.title)?.[1]);
    const before = steps();

    // Apply all: both rows, as the two first options; the proposals are gone.
    await click(applyAll, "Apply all");
    await settle(() => steps() === before + 1, "the step");
    expect(steps()).toBe(before + 1);
    expect(ids("[data-proposal]", "data-proposal")).toEqual([]);
    expect(fixes()).toEqual([
      "B(Ga1) hit 0 → held at 0.667 Å² (starting value); not measured?Release",
      "B(Se2) hit 0 → tied to B(Se1) = 1.050 Å² (same element); not measured on its own?Release",
    ]);
    const applied = adpRows();
    expect(states(applied)).toEqual(["Ga1 B ○ fixed", "Ta1 B ● free", "Se1 B ● free", "Se2 B = tied"]);
    expect(applied[0]).toMatch(/^Ga1 B \| 0\.667/);
    // The step's label names both choices.
    await click(host.querySelector<HTMLButtonElement>("[aria-label=History]")!, "History menu");
    expect(host.querySelector(".wb-history-popover")?.textContent).toContain("B at 0: hold B_Ga1 at 0.667 Å² (starting structure); B at 0: tie B_Se2 = B_Se1 (preferred)");
    await click(host.querySelector<HTMLButtonElement>("[aria-label=History]")!, "History menu");

    // One Back: both rows as the fit left them, and the notice with both B's again.
    await click(buttons().find((b) => b.title === "Back one step (⌘Z / Ctrl+Z)"), "Back");
    await settle(() => fixes().length === 0 && ids("[data-proposal]", "data-proposal").length === 2, "the rows restored");
    expect(adpRows()).toEqual(refined);
    expect(fixes()).toEqual([]);
    expect(ids("[data-proposal]", "data-proposal")).toEqual(["B_Ga1", "B_Se2"]);

    // Each row as its own Apply leaves it. One Apply is a model change, which drops the fit, and with it the other
    // B's options until the next Refine: so each Apply is clicked from the fit, Back between them.
    const firstApply = (id: string): HTMLButtonElement | undefined => notice().querySelector<HTMLButtonElement>(`[data-proposal="${id}"] [data-option] button`) ?? undefined;
    const [heldLine, tiedLine] = [
      "B(Ga1) hit 0 → held at 0.667 Å² (starting value); not measured?Release",
      "B(Se2) hit 0 → tied to B(Se1) = 1.050 Å² (same element); not measured on its own?Release",
    ];
    await click(firstApply("B_Ga1"), "B(Ga1)'s Apply");
    await settle(() => fixes().length === 1, "B(Ga1) applied");
    expect(fixes()).toEqual([heldLine]);
    expect(adpRows()).toEqual([applied[0], refined[1], refined[2], refined[3]]);
    await click(buttons().find((b) => b.title === "Back one step (⌘Z / Ctrl+Z)"), "Back");
    await settle(() => fixes().length === 0 && ids("[data-proposal]", "data-proposal").length === 2, "the fit again");
    await click(firstApply("B_Se2"), "B(Se2)'s Apply");
    await settle(() => fixes().length === 1, "B(Se2) applied");
    expect(fixes()).toEqual([tiedLine]);
    expect(adpRows()).toEqual([refined[0], refined[1], refined[2], applied[3]]);
  });
});
