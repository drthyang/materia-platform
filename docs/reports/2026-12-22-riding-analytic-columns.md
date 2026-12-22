# The analytic columns of powder and PDF fits carry the riding hydrogens (task 036)

The owner's decision of 2026-12-22: fix the analytic Jacobian columns (add the riders' terms),
checked against central differences of fresh problems. Found by the reviewers of #287. Riding
hydrogens are set up on the single-crystal page; a structure that carries them reaches a powder or
PDF fit through a project or an MCP caller.

## What a riding hydrogen does

As SHELXL's riding model (`core/crystal/riding.ts`): its U_iso is uFactor·U_eq of its parent (1.2,
or 1.5 for a methyl or hydroxyl), and its position follows the atoms that place it (its parent, and
for a group's geometry the parent's neighbours). A row on the parent therefore moves the hydrogen
too; a row on the hydrogen's own B or position moves nothing (its value is overwritten by its
parent's), unless the hydrogen refines its own position ("free") or shares one refined U_iso.

## What changed

- **Powder** (`core/workflow/powder.ts`, the occupancy and B_iso columns): a parent's B_iso column
  adds its riders' terms, each times uFactor (B_H = uFactor·B for an isotropic parent; apply.ts writes
  B only onto an isotropic site, so an anisotropic parent's B row moves neither). A B_iso row on a
  hydrogen whose U rides goes to finite differences.
- **PDF** (`core/workflow/pdf.ts`, the fused gradient's requests): a parent's B_iso column adds
  uFactor·∂U/∂B on each of its riders' images; a parent's U mode adds uFactor·U_eq(mode) (U_eq is
  linear in U and the same in every image); a position shift of a parent, or of a neighbour that
  places a hydrogen, adds the hydrogen's move ∂x_H/∂x·axis (`ridingDependence`, the single-crystal
  columns' Jacobian) on each of its images. A row on a hydrogen's own U or position goes to finite
  differences.
- `core/crystal/riding.ts` `uRiders`: each parent's hydrogens whose U_iso follows it, as
  `applyRiding` sets them.

## Evidence

`core/workflow/ridingColumns.test.ts`, the 1b fragment's six riding hydrogens (a methyl, a
methylene, the hydride at its offset), every analytic column against central differences of fresh
problems, each point's error the closest of three steps (h/100, h/10, h: the PDF's ±5σ window puts
steps into a central difference that come and go with the step), relative to the column's largest
entry. Four cases: the powder pattern (X-ray, B_iso and occupancy), and the PDF (neutron, B_iso, U
modes and position shifts) with the hydrogens in their groups, with the carbons anisotropic, and with
the hydride refining its own position and the methyl sharing one refined U_iso.

| Case | On `main` 528e085f | Here |
|---|---|---|
| Powder, parents' columns | 3 off, 1.4 % (B_Ga2) to 38.6 % (B_C1) | every column within 5·10⁻⁷ |
| Powder, hydrogens' own B rows | 6 off, 100 % (analytic, the true derivative is zero) | finite differences |
| PDF, hydrogens in their groups: parents' and neighbours' columns | 18 off, 8.3 % (pos_C4_1) to 181 % (pos_C3_2) | every column within 5·10⁻⁷ |
| PDF, carbons anisotropic (U modes) | 22 off, 8.3 % to 181 % | every column within 5·10⁻⁷ |
| PDF, free hydride, shared methyl U | 14 off, 8.3 % to 181 % | every column within 5·10⁻⁷ |
| PDF, hydrogens' own rows | 18 to 24 off, 100 % | finite differences |

Unchanged elsewhere: a structure without riding hydrogens takes the same arithmetic (a weight of 1;
the same position sum), and the 16 scripted Copilot evaluations and the fit dumps (powder, PDF,
two-phase PDF) are byte-identical to `main`. 43 test files that touch analytic columns, riding or the
PDF fit pass.

## What changes for users

A powder or PDF fit of a structure with riding hydrogens now has the right Jacobian for the parents'
B, U and position rows, so it converges as the finite-difference fit would, with the right esds. No
number changes for a structure without riding hydrogens.
