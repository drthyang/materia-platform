import { describe } from "vitest";
import { dockReplays, SLOW_REPLAY } from "@/agent/replay/dockReplays";

/** The slow one of the dock's scripted replays; the others are in replay.test.ts. */

describe("the dock's scripted replays", () => {
  dockReplays((id) => id === SLOW_REPLAY);
});
