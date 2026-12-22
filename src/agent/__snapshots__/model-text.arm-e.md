# What the model reads: arm E, in place of arm B's

Everything else is arm B's (model-text.arm-b.md): the system prompt with its skill index, the mode lines, and every other tool. The method's stages go by number ("Stage 3") in get_state's `method`, the symmetry review's gate, a refinement's order note and the report.

## The methods, as read_skill gives them

### magnetic-analysis

```markdown
Skill magnetic-analysis

# The method for this step

This skill holds the method for this step. In this configuration its text is a placeholder and gives no guidance on the analysis: no order of work, no rules and no criteria.

## Stages

The app still tracks the method's stages: get_state's `method` lists them by number, done (✓) or not (○), with the next one.

## What to do

Decide the analysis from the data, the tools' answers and the user's request, as you judge best.
```

### my-rietveld-workflow

```markdown
Skill my-rietveld-workflow

# The method for this page

This skill holds the method for this page. In this configuration its text is a placeholder and gives no guidance on the analysis: no order of work, no rules and no criteria.

## Stages

The app still tracks the method's stages: get_state's `method` lists them by number, done (✓) or not (○), with the next one.

## What to do

Decide the analysis from the data, the tools' answers and the user's request, as you judge best.
```

### pdf-workflow

```markdown
Skill pdf-workflow

# The method for this page

This skill holds the method for this page. In this configuration its text is a placeholder and gives no guidance on the analysis: no order of work, no rules and no criteria.

## Stages

The app still tracks the method's stages: get_state's `method` lists them by number, done (✓) or not (○), with the next one.

## What to do

Decide the analysis from the data, the tools' answers and the user's request, as you judge best.
```

### sc-workflow

```markdown
Skill sc-workflow

# The method for this page

This skill holds the method for this page. In this configuration its text is a placeholder and gives no guidance on the analysis: no order of work, no rules and no criteria.

## Stages

The app still tracks the method's stages: get_state's `method` lists them by number, done (✓) or not (○), with the next one.

## What to do

Decide the analysis from the data, the tools' answers and the user's request, as you judge best.
```

## Tools

### review_symmetry

Powder page only. For a fit refined to the best its space group allows that is still not good: reads the REFINED residual at the reflections the space group forbids. Lists the forbidden reflections that still carry intensity, the subgroups of the same lattice that allow them (smallest index first, with their domain counts), and in a centred group those that drop a centring vector (a lost centring: an order the model averages, its sites split in the new model). Refuses, naming the stages left, until the method's required stages are done: intensity differences on known reflections are what refinement fixes, so lowering the symmetry before refining to the best is wrong. The result is a proposal for the user: a lower group is a new model (its CIF), refined again from the start.
