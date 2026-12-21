# Documentation index

Every document in this folder, grouped by what you are trying to do. New to the
workbench? Start with the [user guide](./USER_GUIDE.md), and read
[LIMITATIONS.md](./LIMITATIONS.md) before you rely on a result.

## Using the workbench

| Document | Read it to learn |
| --- | --- |
| [USER_GUIDE.md](./USER_GUIDE.md) | How to run a refinement in the app, task by task: powder, magnetic, single crystal, PDF, the Copilot |
| [COPILOT_SETUP.md](./COPILOT_SETUP.md) | How to connect a model to the Copilot, step by step: API key, local proxy, Ollama, LM Studio, other servers |
| [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) | A 5–10 minute walk through the public demos, with timings, what to say and fallbacks |
| [LIMITATIONS.md](./LIMITATIONS.md) | What is supported, what is approximate, what is missing, and the known issues |
| [COMPARISON.md](./COMPARISON.md) | How the workbench compares with GSAS-II, Jana2020 and FullProf |
| [PROJECT_FORMAT.md](./PROJECT_FORMAT.md) | How a session is saved and reopened (`.materia.json`) |
| [PLOT_DATA_FORMAT.md](./PLOT_DATA_FORMAT.md) | The file a plotting program reads to redraw a powder fit: curves, fit range, reflections with indices |

## The science and methods

| Document | Read it to learn |
| --- | --- |
| [EQUATIONS.md](./EQUATIONS.md) | Every equation in the code, once: the function that implements it, its units, its reference, and where it is written again |
| [REFINEMENT_ENGINE.md](./REFINEMENT_ENGINE.md) | The least-squares engine: Levenberg–Marquardt, esds, posterior sampling, sequential refinement |
| [MAGNETIC_SYMMETRY.md](./MAGNETIC_SYMMETRY.md) | Magnetic space groups and representation analysis — the two routes to allowed moments |
| [SINGLE_CRYSTAL.md](./SINGLE_CRYSTAL.md) | Single-crystal F² refinement, the magnetic-supercell merge, and absorption correction |
| [MICROSTRUCTURE.md](./MICROSTRUCTURE.md) | Crystallite size and microstrain from powder peak broadening |
| [SCATTERING_TABLES.md](./SCATTERING_TABLES.md) | Neutron, X-ray and magnetic form-factor tables: coverage and sources |
| [REFINEMENT_NOTES.md](./REFINEMENT_NOTES.md) | Methods notes on magnetic refinement stability, written as the basis for a methods section |
| [REFERENCES.md](./REFERENCES.md) | The bibliography, including the software this project validates against |
| [`../knowledge/`](../knowledge/) | Domain notes on refinement practice that the engine and the agent tools follow |

## Validation

| Document | Read it to learn |
| --- | --- |
| [VALIDATION.md](./VALIDATION.md) | What is tested, and which results are checked against external tools |
| [demo-qa.md](./demo-qa.md) | The public demos run end to end in a browser at three viewports: the checklist, what was fixed, what remains, and how to re-run it |

## Working on the code

| Document | Read it to learn |
| --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | The layers, the source tree, and the rules the code follows |
| [DATA_MODEL.md](./DATA_MODEL.md) | The core data types, their units and conventions |
| [AGENT_TOOLS.md](./AGENT_TOOLS.md) | The in-app Agent (its tools, skills, rules and eval suite) and the MCP agent tools |
| [AGENT_EXAMPLES.md](./AGENT_EXAMPLES.md) | Worked examples of a language model driving the tools, with real runs |
| [AGENT_EVALS.md](./AGENT_EVALS.md) | The Agent's eval scenarios, how to run them, and the results against real models |
| [AGENT_REVIEW.md](./AGENT_REVIEW.md) | The Agent's analysis tools and skills reviewed: what each computes, what checks it, the gaps, and the fixes |

## Plans

| Document | Status |
| --- | --- |
| [ROADMAP.md](./ROADMAP.md) | The authoritative roadmap for the whole project |
| [PDF_MPDF_ROADMAP.md](./PDF_MPDF_ROADMAP.md) | The real-space PDF and magnetic PDF track |
| [PLAN_SUBGROUPS_AND_INCOMMENSURATE.md](./PLAN_SUBGROUPS_AND_INCOMMENSURATE.md) | Planned next: PDF subgroups and supercells; incommensurate magnetic studies |
| [AGENT_PLAN.md](./AGENT_PLAN.md) | Planned before the Agent's validation: its architecture, tools and skills |
| [PLAN_MULTI_BANK.md](./PLAN_MULTI_BANK.md) | Questions decided on 2026-11-26, nothing built: Rietveld refinement over several time-of-flight banks at once |

## Research

| Document | Read it to learn |
| --- | --- |
| [research/SUBGROUP_ENGINES.md](./research/SUBGROUP_ENGINES.md) | How ISOTROPY/ISODISTORT and the Bilbao server enumerate subgroups and build irreps, isotropy subgroups and symmetry modes, from primary sources; what a MATERIA subgroup engine with supercells needs |

## Reports

| Document | Read it to learn |
| --- | --- |
| [reports/](./reports/) | One report for each change that improves the code: what changed and why, the evidence, what users and the validation will see differently, and what is left |

## Archive

Kept for their detail; each names the document that replaced it.

| Document | What it was |
| --- | --- |
| [archive/REPORT.md](./archive/REPORT.md) | The first build-and-validation report, from July 2026 |
| [archive/IMPROVEMENT_PLAN.md](./archive/IMPROVEMENT_PLAN.md) | The finished plan for magnetic refinement stability and single-crystal co-refinement |
| [archive/REFINEMENT_PROCEDURE.md](./archive/REFINEMENT_PROCEDURE.md) | The seven-step procedure with its code mapping, replaced by the user guide |
| [archive/POWDER_ROADMAP.md](./archive/POWDER_ROADMAP.md) | The powder roadmap, merged into ROADMAP.md |
| [archive/MATURITY_PLAN.md](./archive/MATURITY_PLAN.md) | The maturity plan, merged into ROADMAP.md |

## Keeping these docs readable

- Describe the current state. When something lands, edit the existing text: move
  the item from **Next** to **Done**, or from **Not yet** to **Supported**.
  Don't append dated status notes; git keeps the history.
- Give each fact one home: capabilities and limits in LIMITATIONS, evidence in
  VALIDATION, the order of future work in the roadmaps, UI steps in the user
  guide. Other documents link to it.
- Keep counts that change (tests, tools) out of the docs.
- Keep section numbers that code comments cite, such as `PDF_MPDF_ROADMAP §8`
  and `roadmap F1.1`.
- Every change that improves the code ships with a report in
  [reports/](./reports/), linked from its pull request; the other documents
  describe the state the change leaves.
- The tool tables in AGENT_TOOLS.md are generated: edit `src/mcp/registry.ts`
  (the MCP tools) or `src/agent/tools.ts` (the in-app Agent's), then run
  `npm run gen:tooldoc`.
