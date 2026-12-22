import { describe, it, expect } from "vitest";
import { newSession } from "@/app/powderSession";
import { exampleStructure } from "@/examples/mn3ga";
import { analysisOf } from "@/agent/pages";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";
import type { ToolOutcome } from "@/agent/executor";
import { stagesFor, type MethodText } from "@/agent/method";
import { METHOD_SKILLS, placeholderMethod } from "@/agent/methodPlaceholder";
import { allSkills, skillNamed } from "@/agent/skills";
import { LIVE_TOOLS } from "@/agent/tools";
import { runScenario } from "@/agent/evals/harness";
import { scenario } from "@/agent/evals/scenarios";
import { scriptedModel, type ScriptTurn } from "@/agent/evals/scripted";
import { RIETVELD } from "@/agent/evals/replays";
import { agentSystemPrompt } from "@/agent/systemPrompt";
import { armModel, modelByKey } from "@/agent/validation/run";
import { NEUTRAL_SKILL_DESCRIPTIONS, NEUTRAL_TOOLS } from "@/agent/neutralPrompts";

/**
 * Arm E (docs/VALIDATION.md, "Does the Agent help?"): arm B with the user's
 * written method replaced by a neutral placeholder. On the same saved state
 * the two arms offer the same tools, enforce the same rules and give the
 * same refusals; only the method's own text differs, and none of it reaches
 * the model in arm E.
 */

const parse = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

/** The powder stages' names as the user's method gives them, and by number as the placeholder does. */
const USER = stagesFor("powder").map((s) => s.label);
const NUMBERED = stagesFor("powder", "placeholder").map((s) => s.label);
const alternatives = (labels: readonly string[]): string => labels.map((l) => l.replace(/[()]/g, "\\$&")).join("|");

/**
 * The method's own text: every sentence of eight words or more in a method skill and the references it
 * cites, its wrapped lines joined (a heading or a list item runs into the sentence after it).
 */
const methodSentences = (name: string): string[] => {
  const skill = skillNamed(name)!;
  return [skill.body, ...skill.references.map((r) => r.text)]
    .flatMap((t) => plain(t).split(/(?<=[.;?!])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 8);
};
/**
 * The method's sentences that the prompts both arms share hold word for word (the system prompt as it
 * ships), so arm E reads them too unless the shared prompts are in their neutral form. Any other is a leak.
 */
const SHARED_SENTENCES: readonly string[] = ["When the user asks for a refinement, refine."];

/**
 * Advice of the method's that the shipped prompts give in their own words (docs/VALIDATION.md, "Arm E"):
 * none is left in the prompts' neutral form.
 */
const SHARED_ADVICE: readonly RegExp[] = [
  /scale, background, cell, positions, profile, ADPs/,
  /When the user asks for a refinement, refine/,
  /usually the one the method frees later/,
  /never an extra peak/,
  /a fixed freeing sequence/,
  /Tie when two values trade off/,
  /alternate the two groups/,
  /Do one stage at a time/,
  /starts just below the first reflection/,
  /An absence flag is NOT a reason/,
  /one site's B rails toward 0/,
  /a correction answers a residual's signature/,
  /Prefer the same-element tie/,
  /align the pattern \(scale, background, cell, zero\) first/,
  /the approach in a sentence/,
];

/** Text with its Markdown emphasis and code marks dropped and its whitespace collapsed, so a sentence matches however it is set or wrapped. */
const plain = (t: string): string => t.replace(/[*`_]/g, "").replace(/\s+/g, " ");

describe("arm E: the method's placeholder", () => {
  it("is set by the validation's runner for arm E only, beside arm C's skills: false; the neutral prompts for B and E alike", () => {
    const model = modelByKey("qwen")!;
    expect(armModel({ arm: "B", model, neutralPrompts: true })).toMatchObject({ neutralPrompts: true });
    expect(armModel({ arm: "E", model, neutralPrompts: true })).toMatchObject({ neutralPrompts: true, methodText: "placeholder" });
    expect(armModel({ arm: "B", model }).neutralPrompts).toBeUndefined();
    expect(() => armModel({ arm: "C", model, neutralPrompts: true })).toThrow(/for arms B and E/);
    expect(armModel({ arm: "E", model })).toMatchObject({ methodText: "placeholder" });
    expect(armModel({ arm: "E", model }).skills).toBeUndefined();
    expect(armModel({ arm: "B", model }).methodText).toBeUndefined();
    expect(armModel({ arm: "C", model })).toMatchObject({ skills: false });
    expect(armModel({ arm: "C", model }).methodText).toBeUndefined();
  });

  it("serves a placeholder for each method under its own name, and every other skill as written", async () => {
    // The methods: each page's, and the magnetic step's.
    expect([...METHOD_SKILLS].sort()).toEqual(["magnetic-analysis", "my-rietveld-workflow", "pdf-workflow", "sc-workflow"]);
    const port = sessionPort(newSession(exampleStructure())).port;
    const e = executor(fakeHost(port).host, true, { readMethods: false, methodText: "placeholder" }).ex;
    const b = executor(fakeHost(port).host, true, { readMethods: false }).ex;
    for (const name of METHOD_SKILLS) {
      const out = await e.run("read_skill", { name });
      expect(out.isError).toBe(false);
      expect(out.text).toBe(`Skill ${name}\n\n${placeholderMethod(name)}`);
      const text = plain(out.text);
      const sentences = methodSentences(name);
      expect(sentences.length, name).toBeGreaterThan(20);
      expect(sentences.filter((s) => text.includes(s)), name).toEqual([]);
      // The placeholder cites no references: one of the method's is refused as for a skill with none.
      const ref = skillNamed(name)!.references[0];
      if (ref) expect((await e.run("read_skill", { name, reference: ref.name })).text).toBe(`Error: ${name} has no reference "${ref.name}"`);
    }
    for (const skill of allSkills().filter((s) => !METHOD_SKILLS.has(s.name))) {
      expect((await e.run("read_skill", { name: skill.name })).text).toBe((await b.run("read_skill", { name: skill.name })).text);
    }
  });

  it("on the same saved state, gives the same answer as arm B to every gate and rule, the method's names aside", async () => {
    // Each arm on its own copy of one state: the scale, the peak width and a B value free.
    const arm = (methodText: MethodText) => {
      const start = newSession(exampleStructure());
      const { port } = sessionPort({ ...start, powderParams: start.powderParams.map((p) => ({ ...p, fixed: !["scale", "width", "B_Mn1"].includes(p.id) })) });
      const { host, records } = fakeHost(port);
      const { ex, asked } = executor(host, true, { readMethods: false, methodText });
      return { ex, asked, records, key: analysisOf(port) };
    };
    const b = arm("user");
    const e = arm("placeholder");
    // The same calls in both arms, in order.
    const steps: { readonly name: string; readonly input?: Record<string, unknown> }[] = [
      { name: "set_free", input: { free: ["bkg0"] } }, // the method not read yet: refused
      { name: "read_skill", input: { name: "my-rietveld-workflow" } },
      { name: "refine" }, // instrument terms with a B value: a firm rule
      { name: "set_free", input: { fix: ["width", "B_Mn1"], free: ["occ_Mn1"] } },
      { name: "refine" }, // a bare occupancy: a firm rule
      { name: "allow_exception", input: { rule: "bare-occupancy", reason: "isotopic contrast" } },
      { name: "set_free", input: { free: ["occ_Ga1"] } },
      { name: "refine" }, // the scale with every occupancy: the correlation guard
      { name: "review_symmetry" }, // the stages not refined: the symmetry gate
      { name: "set_free", input: { fix: ["occ_*"], free: ["B_Mn1"] } },
      { name: "refine" }, // the ADPs before the method's earlier stages: runs, with a note
      { name: "get_state" },
      { name: "write_report", input: { summary: "The ADPs refined with the scale; nothing else was refined." } },
    ];
    const kinds: string[] = [];
    for (const step of steps) {
      const ob: ToolOutcome = await b.ex.run(step.name, step.input ?? {});
      const oe: ToolOutcome = await e.ex.run(step.name, step.input ?? {});
      const what = `${step.name} ${JSON.stringify(step.input ?? {})}`;
      // The same outcome: done, refused (by the same gate or rule), declined or unchanged.
      expect([oe.isError, oe.status, oe.refusedBy], what).toEqual([ob.isError, ob.status, ob.refusedBy]);
      kinds.push(ob.refusedBy ?? ob.status ?? "");
      if (step.name === "read_skill") {
        expect(oe.text).toBe(`Skill my-rietveld-workflow\n\n${placeholderMethod("my-rietveld-workflow")}`);
      } else if (ob.refusedBy === "symmetry-gate") {
        // The same stages hold it back, named by number.
        expect(ob.text).toMatch(new RegExp(`each to convergence: (${alternatives(USER)})`));
        expect(oe.text).toBe(renumber(ob.text));
      } else if (ob.refusedBy) {
        // A firm rule, the correlation guard and the method gate answer word for word alike.
        expect(oe.text, what).toBe(ob.text);
      }
    }
    expect(kinds).toEqual(["method", "ok", "firm-rule", "ok", "firm-rule", "ok", "ok", "correlation", "symmetry-gate", "ok", "ok", "ok", "ok"]);
    // The same approvals asked, and the same record kept: stages, exceptions.
    expect(e.asked.map((x) => [x.tool, x.preview, !!x.alwaysAsk])).toEqual(b.asked.map((x) => [x.tool, x.preview, !!x.alwaysAsk]));
    const { notes: _n, start: _s, ...rb } = b.records.get(b.key)!;
    const { notes: _m, start: _t, ...re } = e.records.get(e.key)!;
    expect({ ...re, exceptions: re.exceptions.map((x) => x.rule) }).toEqual({ ...rb, exceptions: rb.exceptions.map((x) => x.rule) });
  }, 60_000);

  it("lists the same stages, done or not, in get_state and a refinement's order note, by number", async () => {
    const run = async (methodText: MethodText) => {
      const start = newSession(exampleStructure());
      const { port } = sessionPort({ ...start, powderParams: start.powderParams.map((p) => ({ ...p, fixed: !["scale", "B_Mn1"].includes(p.id) })) });
      const { ex } = executor(fakeHost(port).host, true, { methodText });
      const refined = parse((await ex.run("refine", {})).text);
      const method = parse((await ex.run("get_state", {})).text).method as { skill: string; stages: string[]; next: string };
      return { note: refined.methodNote as string, method };
    };
    const [b, e] = [await run("user"), await run("placeholder")];
    expect(b.note).toMatch(/^Out of the method's order \(my-rietveld-workflow\): adps refined before scale, background, cell, positions, profile\./);
    expect(e.note).toBe(renumber(b.note));
    expect(e.note).toMatch(/: stage 6 refined before stage 3, stage 4, stage 5\./);
    expect(e.method.skill).toBe(b.method.skill);
    expect(e.method.stages).toEqual(b.method.stages.map(renumber));
    expect(e.method.stages[5]).toBe("✓ Stage 6");
    expect(e.method.next).toBe(renumber(b.method.next));
  }, 30_000);

  it("keeps each neutral form to a tool or a skill there is, in other words than the shipped text", () => {
    for (const [name, n] of Object.entries(NEUTRAL_TOOLS)) {
      const spec = LIVE_TOOLS.find((t) => t.name === name);
      expect(spec, name).toBeDefined();
      expect(n.description, name).not.toBe(spec!.description);
      for (const input of Object.keys(n.inputs ?? {})) expect(Object.keys(spec!.inputSchema), name).toContain(input);
    }
    for (const [name, text] of Object.entries(NEUTRAL_SKILL_DESCRIPTIONS)) {
      expect(skillNamed(name)?.description, name).toBeDefined();
      expect(text, name).not.toBe(skillNamed(name)!.description);
    }
    // The prompts as they ship keep every passage; the neutral form keeps none.
    const shipped = agentSystemPrompt();
    const neutral = agentSystemPrompt({ neutral: true });
    const prompts = (system: string, neutralTools: boolean): string =>
      [system, ...LIVE_TOOLS.map((t) => (neutralTools ? NEUTRAL_TOOLS[t.name]?.description : undefined) ?? t.description)].join("\n");
    expect(SHARED_ADVICE.filter((a) => !a.test(prompts(shipped, false))).map(String)).toEqual([]);
    expect(SHARED_ADVICE.filter((a) => a.test(prompts(neutral, true))).map(String)).toEqual([]);
    // Arm C's prompt is its own: the neutral setting leaves it alone.
    expect(agentSystemPrompt({ skills: false, neutral: true })).toBe(agentSystemPrompt({ skills: false }));
  });

  it("offers arm B's prompt and tools, and no trace of the method's text reaches the model or the report", async () => {
    // A session that touches every place the method shows: read_skill (and a reference of it), get_state's
    // checklist, a refinement out of the method's order (the ADPs first), the symmetry review's gate, and the report.
    const script: ScriptTurn[] = [
      { calls: [RIETVELD, { name: "read_skill", input: { name: "my-rietveld-workflow", reference: "rietveld_notes" } }, { name: "get_state" }] },
      { calls: [{ name: "set_free", input: { free: ["B_Mn1", "B_Ga1"] } }, { name: "refine" }] },
      { calls: [{ name: "review_symmetry" }] },
      { calls: [{ name: "write_report", input: { summary: "The ADPs refined with the scale, the background and the cell." } }] },
      { text: "The ADPs refined." },
    ];
    type Request = { system?: unknown; tools?: { name: string; description: string; input_schema: unknown }[]; messages?: unknown };
    const seen = async (methodText: MethodText, toolScope: "all" | "stage", neutralPrompts = false) => {
      const stand = await scriptedModel(script);
      try {
        const result = await runScenario(scenario("full-refinement"), { ...stand.model, toolScope, ...(methodText === "placeholder" ? { methodText } : {}), ...(neutralPrompts ? { neutralPrompts } : {}) });
        const requests = (stand.requests() as Request[]).map((r) => ({ system: r.system, tools: r.tools ?? [], messages: r.messages }));
        // What the model reads, and what the run keeps besides: the reports and the notices.
        const read = strings(requests.map((r) => [r.system, r.tools, r.messages]));
        const kept = strings([result.run.reports.map((r) => r.markdown), result.run.notices]);
        expect(result.run.reports.length, `${methodText} ${toolScope}`).toBe(1);
        return { requests, offered: stand.offered(), text: plain(`${read}\n${kept}`), prompts: strings(requests.map((r) => [r.system, r.tools])) };
      } finally {
        await stand.close();
      }
    };
    // The sentences both arms read in the shared prompt are there for both, not served by the method.
    for (const s of SHARED_SENTENCES) expect(plain(agentSystemPrompt())).toContain(s);
    const sentences = [...METHOD_SKILLS].flatMap(methodSentences).filter((s) => !SHARED_SENTENCES.includes(s));
    const labels = alternatives(USER);
    const lower = alternatives(USER.map((l) => l.toLowerCase()));
    // The stages by the user's names, where the method's names stand: the checklist, the gate, the note, the report.
    const named = [
      new RegExp(`[✓○] (${labels})`),
      new RegExp(`each to convergence: (${labels})`),
      new RegExp(`refined before (${lower})|\\): (${lower}) refined before`),
      new RegExp(`Method stages not yet refined to convergence: (${labels})`),
      new RegExp(`Refine[^|\\n]* · (${labels})`),
    ];
    const traces = (text: string): string[] => [...sentences.filter((s) => text.includes(s)), ...named.filter((m) => m.test(text)).map(String)];
    for (const scope of ["all", "stage"] as const) {
      const [b, e] = [await seen("user", scope), await seen("placeholder", scope)];
      expect(traces(e.text), scope).toEqual([]);
      // The same probe finds the method in arm B: its text read, its stages named.
      expect(traces(b.text).length, scope).toBeGreaterThan(20);
      expect(named.filter((m) => m.test(b.text)).length, scope).toBeGreaterThanOrEqual(4);
      // Arm E reads the placeholder, and the stages by number.
      expect(e.text).toContain(plain(placeholderMethod("my-rietveld-workflow")));
      expect(e.text).toMatch(/[✓○] Stage \d/);
      // The same prompt, and the same tools on every request: names, inputs and descriptions, bar the one that quotes the stages.
      expect(e.requests.length, scope).toBe(b.requests.length);
      expect(e.offered, scope).toEqual(b.offered);
      e.requests.forEach((re, i) => {
        const rb = b.requests[i]!;
        expect(re.system, `${scope} #${i}`).toEqual(rb.system);
        expect(re.tools.map((t) => [t.name, t.input_schema])).toEqual(rb.tools.map((t) => [t.name, t.input_schema]));
        for (const t of re.tools) {
          const spec = LIVE_TOOLS.find((x) => x.name === t.name)!;
          expect(t.description, t.name).toBe(spec.withPlaceholder ?? rb.tools.find((x) => x.name === t.name)!.description);
        }
      });
    }
    expect(LIVE_TOOLS.filter((t) => t.withPlaceholder).map((t) => t.name)).toEqual(["review_symmetry"]);

    // Under the shared prompts' neutral form, set alike in both arms: the same prompt and tools word for word,
    // and not one of the method's sentences, or of its advice in the prompts' own words, reaches arm E.
    const all = [...METHOD_SKILLS].flatMap(methodSentences);
    for (const scope of ["all", "stage"] as const) {
      const [b, e] = [await seen("user", scope, true), await seen("placeholder", scope, true)];
      expect([...all.filter((x) => e.text.includes(x)), ...named.filter((m) => m.test(e.text)).map(String)], scope).toEqual([]);
      expect(SHARED_ADVICE.filter((a) => a.test(e.prompts) || a.test(b.prompts)).map(String), scope).toEqual([]);
      expect(all.filter((x) => b.text.includes(x)).length, scope).toBeGreaterThan(20);
      expect(e.offered, scope).toEqual(b.offered);
      e.requests.forEach((re, i) => {
        expect([re.system, re.tools], `${scope} #${i}`).toEqual([b.requests[i]!.system, b.requests[i]!.tools]);
      });
    }
  }, 120_000);
});

/** Arm B's text with the powder stages' names put by number, as arm E gives them. */
function renumber(text: string): string {
  let out = text;
  // Longest first, so "Symmetry review (last)" is not read as a shorter name.
  const order = USER.map((label, i) => ({ label, to: NUMBERED[i]! })).sort((x, y) => y.label.length - x.label.length);
  for (const { label, to } of order) {
    out = out.split(label).join(to).split(label.toLowerCase()).join(to.toLowerCase());
  }
  return out;
}

/** Every string in a JSON value, one per line. */
function strings(value: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return out.join("\n");
}
