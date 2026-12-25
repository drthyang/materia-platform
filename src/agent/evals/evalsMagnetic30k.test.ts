import { describe } from "vitest";
import { scenarioReplays } from "@/agent/evals/scenarioReplays";

/**
 * The scripted eval suite (see evals.test.ts), the slow scenarios (four-minute cases): today magnetic-30k alone.
 * Each of its three cases is in a file of its own, so that they run side by side:
 * the good replay here, the others in evalsMagnetic30kStage.test.ts and evalsMagnetic30kBad.test.ts.
 */

describe("Agent evals, scripted", () => {
  scenarioReplays("slow");
});
