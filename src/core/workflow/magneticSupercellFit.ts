/**
 * The supercell panel's fit: the page's joint nuclear + magnetic fit
 * (core/workflow/magnetic.ts) of a commensurate k, in the magnetic supercell.
 *
 * The supercell is another description of the same crystal, so every term of
 * the base cell's intensity,
 *
 *   I(h) = k·k_b · Σ_m w_m · ( y_m·|F_N(R_m·h)|² + |F_M⊥(R_m·h)|² ),
 *
 * has its value there. With D = diag(n₁, n₂, n₃), N = n₁n₂n₃ and h′ = D·h:
 *
 *  - |F′(h′)|² = N²·|F(h)|², nuclear and magnetic, so the scale is k′ = k/N².
 *  - Extinction. d, λ and 2θ are the reflection's own and do not change.
 *    SHELXL's y depends on x·|F|², so x′ = x/N². Becker–Coppens' depends on
 *    x·|F|²/V², and V′² = N²·V², so its parameter is the same number.
 *  - A twin law acts on indices, h → R·h, so R′ = D·R·D⁻¹. It takes every
 *    nuclear reflection to a nuclear one. It can take a satellite to a point
 *    that is on no node of the supercell's lattice, (k, h + ¼, −l) for
 *    k = (¼, 0, 0): that domain has no intensity there (`scatters`,
 *    singleCrystalRefinement.ts). The fractions w_m are the same.
 *  - The batch scales k_b go with the reflections, by batch number. A satellite
 *    file's batch is the nuclear file's of the same number: one measurement.
 *    One the nuclear file does not have is on the first batch's scale.
 *  - Weights. σ is the measurement's own. In WGHT's σ² + (aP)² + b·k·P, P is on
 *    the data's scale and the same, so a′ = a, and b′·k′ = b·k gives b′ = b·N².
 *
 * All of them are held at the page's values. The scale and the moments refine.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { ShelxWeighting, SingleCrystalDataset, TwinLaw } from "@/core/diffraction/types";
import type { Vec3 } from "@/core/math/types";
import { buildModulatedMomentModel, expandStructureToSupercell, mergeToMagneticSupercell, type MagneticSupercell, type ModulatedIon, type SupercellExpansion } from "@/core/magnetic/magneticSupercell";
import type { MagneticModel } from "@/core/magnetic/types";
import { readK } from "@/core/magnetic/propagation";
import { centringTranslations } from "@/core/crystal/symmetry";
import { vectorText } from "@/core/export/fullprofInt";
import { resolveTies } from "@/core/refinement/constraints";
import type { ParameterBinding, ParameterKind, RefinementParameter } from "@/core/refinement/types";
import { singleCrystalRefinementComparison } from "@/core/workflow/singleCrystalRefinement";

/** The page's rows, beside the atoms' own, that make the nuclear intensity: held in the supercell fit. */
const HELD: ReadonlySet<ParameterKind> = new Set<ParameterKind>(["extinction", "batchScale", "twinFraction"]);

export interface SupercellFitInput {
  /** The structure as refined, in its own cell. */
  readonly structure: StructureModel;
  /** The nuclear reflections as the page fits them: with its extinction model, weighting scheme and twin laws. */
  readonly nuclear: SingleCrystalDataset;
  /** The satellites, each as the fundamental h of h + k. */
  readonly magnetic: SingleCrystalDataset;
  readonly k: Vec3;
  readonly ions: readonly ModulatedIon[];
  /** The amplitude each starts from (µB). */
  readonly moment: number;
  /** The page's rows and bindings: the extinction, batch scales and twin fractions are read from them. */
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
}

export interface SupercellFit {
  readonly expansion: SupercellExpansion;
  readonly magnetic: MagneticModel;
  readonly dataset: SingleCrystalDataset;
  /** The scale and one amplitude per ion, free; the held terms. */
  readonly parameters: readonly RefinementParameter[];
  readonly bindings: readonly ParameterBinding[];
  /** The amplitude row of each ion, in order. */
  readonly amplitudes: readonly string[];
}

const cells = ({ multiplicity: [a, b, c] }: MagneticSupercell): number => a * b * c;

/** R′ = D·R·D⁻¹: the law on the supercell's indices. */
export function supercellTwinLaw({ matrix }: TwinLaw, { multiplicity: n }: MagneticSupercell): TwinLaw {
  const row = (i: 0 | 1 | 2): [number, number, number] => [(matrix[i][0] * n[i]) / n[0], (matrix[i][1] * n[i]) / n[1], (matrix[i][2] * n[i]) / n[2]];
  return { matrix: [row(0), row(1), row(2)] };
}

/** WGHT a b for the supercell's scale. */
const supercellWeighting = (w: ShelxWeighting, cell: MagneticSupercell): ShelxWeighting => ({ a: w.a, b: w.b * cells(cell) ** 2 });

/** The scale that fits the nuclear reflections with every other term as it is, k = Σ Fo²·Fc² / Σ (Fc²)²; the satellites have no nuclear |F|². */
function startingScale(structure: StructureModel, dataset: SingleCrystalDataset, held: readonly RefinementParameter[], bindings: readonly ParameterBinding[]): number {
  const unit: RefinementParameter = { id: "scale", label: "s", kind: "scale", value: 1, initialValue: 1, fixed: false, min: 0 };
  const { rows } = singleCrystalRefinementComparison(structure, dataset, [unit, ...held], bindings);
  let num = 0;
  let den = 0;
  for (const r of rows) {
    num += r.foSq * r.fcSq;
    den += r.fcSq * r.fcSq;
  }
  return den > 0 && num > 0 ? num / den : 1;
}

/** The problem of the supercell panel, ready for the joint fit (`refineMagneticSingleCrystal` and its multi-start). */
export function magneticSupercellFit(input: SupercellFitInput): SupercellFit {
  const { nuclear } = input;
  // k as the merge reads it, before anything is built of it: each component the fraction it is written as (0.3333 is ⅓, and the
  // moments are modulated by ⅓ exactly: the supercell repeats only with the exact fraction); refused otherwise, with the reason.
  const read = readK(input.k);
  if ("refused" in read) throw new Error(`k = ${vectorText(input.k)}: ${read.refused}`);
  const { k } = read;
  // The whole-number k first, in the merge's words for this cell.
  const centrings = centringTranslations(input.structure.spaceGroup.operations);
  if (k.every((c) => c === Math.round(c))) mergeToMagneticSupercell(nuclear, input.magnetic, k, undefined, undefined, centrings);
  const expansion = expandStructureToSupercell(input.structure, k);
  const cell = expansion.supercell;
  const { dataset: merged } = mergeToMagneticSupercell(nuclear, { ...input.magnetic, radiation: nuclear.radiation }, k, undefined, undefined, centrings);
  const dataset: SingleCrystalDataset = {
    ...merged,
    ...(nuclear.extinctionModel ? { extinctionModel: nuclear.extinctionModel } : {}),
    ...(nuclear.weighting ? { weighting: supercellWeighting(nuclear.weighting, cell) } : {}),
    ...(nuclear.twinLaws ? { twinLaws: nuclear.twinLaws.map((law) => supercellTwinLaw(law, cell)) } : {}),
  };

  const values = resolveTies(input.parameters, Object.fromEntries(input.parameters.map((p) => [p.id, p.value])));
  const shelxl = (nuclear.extinctionModel ?? "shelx") === "shelx";
  const held = input.parameters.filter((p) => HELD.has(p.kind)).map(({ expression: _tie, ...p }): RefinementParameter => {
    const value = p.kind === "extinction" && shelxl ? values[p.id]! / cells(cell) ** 2 : values[p.id]!;
    return { ...p, value, initialValue: value, fixed: true };
  });
  const heldIds = new Set(held.map((p) => p.id));
  const heldBindings = input.bindings.filter((b) => heldIds.has(b.parameterId)).map((b) => ({ ...b, targetId: dataset.id }));

  const scaleBinding: ParameterBinding = { parameterId: "scale", kind: "scale", targetId: dataset.id };
  const start = startingScale(expansion.structure, dataset, held, [scaleBinding, ...heldBindings]);
  const scale: RefinementParameter = { id: "scale", label: "scale k = OSF²", kind: "scale", value: start, initialValue: start, fixed: false, min: 0 };
  const moments = buildModulatedMomentModel(expansion, k, input.ions, input.moment);
  return {
    expansion,
    magnetic: moments.magnetic,
    dataset,
    parameters: [scale, ...held, ...moments.params.map((p) => ({ ...p, fixed: false }))],
    bindings: [scaleBinding, ...heldBindings, ...moments.bindings],
    amplitudes: moments.params.map((p) => p.id),
  };
}
