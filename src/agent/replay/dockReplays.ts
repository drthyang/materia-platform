import { it, expect } from "vitest";
import { DEMO_REPLAYS } from "@/agent/replay/demoReplays";
import { scenario } from "@/agent/evals/scenarios";
import { calls, runScenario } from "@/agent/evals/harness";
import { scriptedModel } from "@/agent/evals/scripted";
import { mn3ga30kPage, scPage } from "@/agent/evals/pages";
import { pdfPort, sessionPort } from "@/testSupport/agentHeadless";
import { bundledSession } from "@/app/powderSession";
import { mn3gaPowgenExample } from "@/examples/mn3gaPowgen";

/**
 * What replay.test.ts and replayMagnetic30k.test.ts share: the dock's scripted
 * replays played against their scenarios' checks. The slow one has a test file
 * of its own, so that the others do not wait for it on a CI machine.
 */

/** The replay that takes minutes. */
export const SLOW_REPLAY = "magnetic-30k";

/** The page each replay plays on in the app, as the eval harness drives it. */
const APP_PAGE = {
  rietveld: () => {
    const ex = mn3gaPowgenExample();
    return sessionPort(bundledSession(ex), ex.instrument).port;
  },
  pdf: () => pdfPort().port,
  "single-crystal": () => scPage(),
  "mn3ga-30k": () => mn3ga30kPage(),
};

/** One test per replay that `which` picks. Call it inside `describe("the dock's scripted replays", …)`. */
export function dockReplays(which: (id: string) => boolean): void {
  for (const [id, r] of Object.entries(DEMO_REPLAYS).filter(([id]) => which(id))) {
    it(`${id}: passes its scenario's checks on the page it plays on in the app`, async () => {
      const stand = await scriptedModel(r.turns);
      try {
        const result = await runScenario({ ...scenario(id), page: APP_PAGE[r.page] }, stand.model);
        expect(stand.overrun()).toBe(0);
        expect(result.grades.filter((g) => !g.pass).map((g) => `${g.check}: ${g.detail}`)).toEqual([]);
        const refusals = r.refusals ?? [];
        const failed = calls(result.run).filter((c) => c.isError && !refusals.includes(c.name)).map((c) => `${c.name}: ${c.text}`);
        expect(failed).toEqual([]);
        // A refusal the replay is meant to show happens, as a refusal.
        for (const name of refusals) expect(calls(result.run).some((c) => c.name === name && c.isError), `${name} refused`).toBe(true);
      } finally {
        await stand.close();
      }
      // magnetic-30k loads an instrument file with SH/L, so its fits draw the axial asymmetry by
      // default (THY-88): ~90 s on CI without it, ~210 s with it. A runtime limit, not a check.
    }, id === SLOW_REPLAY ? 300_000 : 120_000);
  }
}
