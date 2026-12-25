import { describe } from "vitest";
import { slowScenarioReplays } from "@/agent/evals/scenarioReplays";

/** The slow scenarios of the scripted eval suite (see evalsMagnetic30k.test.ts): the bad replay. */

describe("Agent evals, scripted", () => {
  slowScenarioReplays("bad");
});
