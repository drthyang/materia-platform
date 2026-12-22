/**
 * The validation's arm E (docs/VALIDATION.md, "Does the Agent help?"): the
 * Agent exactly as arm B, with the user's written method replaced by a
 * neutral placeholder of the same form. A research setting, off in the app:
 * nothing in the app sets it; the eval harness and the validation's runner
 * do (ChatConfig and ExecutorOptions `methodText: "placeholder"`).
 *
 * Only the method's own text changes. The methods are the skills a change
 * waits on: each page's (PAGE_METHOD) and a step's (a tool's `skill`, the
 * magnetic step's). read_skill on one answers with the placeholder below,
 * under the skill's own name, with no references; the stages the app tracks
 * go by number wherever the model reads them (method.ts, MethodText). The
 * skill index, the read step, the stages and their transitions, the tools,
 * the rules and gates, the approvals and the limits stay arm B's.
 */

import { LIVE_TOOLS } from "@/agent/tools";
import { PAGE_METHOD, readSkill } from "@/agent/skills";
import type { MethodText } from "@/agent/method";

/** The skills that are a method: read before a change on their page or step. */
export const METHOD_SKILLS: ReadonlySet<string> = new Set([
  ...Object.values(PAGE_METHOD),
  ...LIVE_TOOLS.flatMap((t) => (t.skill ? [t.skill] : [])),
]);

/** Whether a method skill is a page's (else a step's, as the magnetic step's). */
const isPageMethod = (name: string): boolean => (Object.values(PAGE_METHOD) as string[]).includes(name);

/**
 * The placeholder for a method skill: a skill page of the method's form (a
 * title, sections, Markdown) that gives no guidance on the analysis. Its
 * words are a scientific decision: approved by the user on 2026-12-17.
 */
export function placeholderMethod(name: string): string {
  const where = isPageMethod(name) ? "page" : "step";
  return [
    `# The method for this ${where}`,
    "",
    `This skill holds the method for this ${where}. In this configuration its text is a placeholder and gives no guidance on the analysis: no order of work, no rules and no criteria.`,
    "",
    "## Stages",
    "",
    "The app still tracks the method's stages: get_state's `method` lists them by number, done (✓) or not (○), with the next one.",
    "",
    "## What to do",
    "",
    "Decide the analysis from the data, the tools' answers and the user's request, as you judge best.",
  ].join("\n");
}

/**
 * What read_skill answers: the skill as readSkill gives it, or, for a method
 * under the placeholder, the placeholder in the same frame ("Skill <name>",
 * then its text). The placeholder cites no references, so a reference of a
 * method is refused as a skill without one is.
 */
export function readMethodSkill(name: string, reference: string | undefined, text: MethodText): string {
  if (text === "user" || !METHOD_SKILLS.has(name)) return readSkill(name, reference);
  if (reference !== undefined) throw new Error(`${name} has no reference "${reference}"`);
  return `Skill ${name}\n\n${placeholderMethod(name)}`;
}
