# Ties that follow other ties, in the fit

2026-12-21 · follows #270, which stated the limit this removes

## What was wrong

B follows A and C follows B: moving A moves C. Only A's direct followers were in
the analytic derivatives of the PDF's occupancies and of the single crystal, and
no esd went past the first tie. The fit could stop beside its minimum and say
"converged". Invented structures, with noise:

| | Chain, before | The same model with direct ties | Chain, now |
| --- | --- | --- | --- |
| single crystal, three B's: B | 0.435(30) | 0.461(36) | 0.461(36) |
| PDF, Co = Fe, Mn = 1 − (Fe + Co): occ(Fe) | 0.2996(11) | 0.2998(9) | 0.2998(9) |
| … esd of occ(Mn) = 1 − 2·occ(Fe) | 0.0011 | 0.0017 | 0.0017 |
| powder page, the same ties: esd of occ(Mn) over esd of occ(Fe) | 1 | 2 | 2 |
| a free, b = a, c = 1 − (a + b), d = b: esd of d | none | that of a | that of a |

## What changed

`tieDependence` (`core/refinement/constraints.ts`) works out how each tied row
depends on the untied ones, through any chain: ∂(tied)/∂(untied), exact and
constant through linear and sum ties. It stands on the order `resolveTies` works
the ties out in (#270). Every reader uses it:

| Where ties are read | Before | Now | Checked by |
| --- | --- | --- | --- |
| Single crystal, analytic columns (`singleCrystalRefinement.ts`) | direct followers | all, through linear ties; differences where a sum or a magnitude is on the way, as for a direct one | columns against central differences; whole fits against direct ties |
| PDF, analytic columns: serial, the parallel blocks, the two-phase ξ fit, the NUTS gradient (`pdf.ts`) | direct followers | all, for occupancies that occupancies follow; differences for the rest, as before | the same, and the blocks joined, and χ²'s gradient |
| PDF, a restraint on a tied row | its derivative was 0 (**direct ties too**) | the coefficient times the tie's factor | against central differences: −4, was 0 |
| Powder, analytic columns (`powder.ts`) | differences for any row that others follow: right | the same, asked of the one place | against central differences |
| Several powder or PDF phases, nuclear + magnetic single crystal, magnetic powder, mPDF | no analytic columns: differences of a curve that has every tie | unchanged | two of these held to the curve in the test; the others read |
| Esds: panel, report, CIF, the Agent (`esdsWithTies`, `structureTable.ts`) | one tie deep | through any chain | against direct ties, and the scatter of 400 noisy sets |
| Esd of a row that follows several free ones (`engine.ts`) | rows named in its own tie | the free rows at the end of the chain, from the full covariance | the same |
| Esds of bond lengths (`bondEsds.ts`) | a moved position left its followers behind (**direct ties too**) | they move with it | two atoms moving together: 0, was 0.0030 Å |
| Which correlated pairs are reported (`correlationGuard.ts`) | rows a sum names | the free rows it comes down to | a pair in a chain |
| PDFfit2 export | through any chain | unchanged | read |

**A magnitude tie** (`hypot`) is not linear. Its derivative comes from central
differences, and its row has no esd, both as before.

## What moves

- **Fits with no ties, or direct ties, are bit for bit as before**: 192 fits (PDF,
  powder, single crystal; B's and occupancies; one leader, two followers, a
  complement, sums, a magnitude), each with its esds and correlations, and 24 fits
  of the powder page with shared sites, in every iteration.
- Two things move with direct ties too, because they were wrong: a PDF fit with a
  restraint on a tied row, and the esds of bonds between atoms whose positions are
  tied. The pages make neither; a caller of the MCP tools can.

## Saved projects

A chain needs a tie made onto a row that is tied already. In the app only the
powder page can make one: a tie the user makes to or between the occupancies of a
shared site, whose last one follows the others. The PDF page's own ties all read
untied rows, and the single-crystal page repoints a new tie to the leader.

- **Values in projects made in the app are right**: the powder page takes the rows
  others follow by differences.
- **Error bars of a chain's last rows were too small, or missing.** Where the chain
  comes down to one free row, opening the project now shows them right, with no
  refinement. Where it comes down to several, the saved number stays until the next
  refinement.
- **Values can be wrong in a PDF or single-crystal project made elsewhere** (by the
  MCP tools, or by hand) with a chain and a fit in it.

MATERIA can recognise both when it opens a project: the rows say whether there is a
chain, and the project says whether it holds a fit. Whether a value is off needs a
refinement. Recommendation: a notice in the bar for a project with a chain and a
saved fit, "refine again", and nothing changed until then. Not built.

## Evidence

- `src/core/workflow/chainedTies.test.ts` (52 tests): chains of 2, 3 and 4, in both
  orders of the rows, for B's and occupancies, in four kinds of fit, against central
  differences and against direct ties; whole fits in the same path, values, esds;
  esds against the scatter of 400 linear and 60 single-crystal noisy sets.
- `src/app/chainedTieEsds.test.ts` (1 test): the powder page's chain.
- 23 of these 53 fail before the change. The others are fits that were right.

## Not done

- A combination of twin fractions (the Flack x of several laws) with one fraction
  tied has no esd, as before.
- A site whose position is tied counts as held when a polar group's floating origin
  is looked for, directly tied too, as before.

## Checks

`npm run lint` and `npm run build` are clean. `npm test`: 523 files passed, 42
skipped; 5113 tests passed, 404 skipped; 0 failed.
