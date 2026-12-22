/**
 * The powder page's magnetic analysis step, as the Agent drives it: the same
 * changes the user makes there — the magnetic ions, the propagation vector k
 * (searched from the residual peaks, or set), the magnetic space groups of the
 * little group of k, their fit against the data, the moments of the one
 * chosen — as a handle on the step's store (app/magneticStep.ts,
 * MagneticStep), which the panel renders and publishes on the powder port and
 * the headless page holds. The views here are plain data, built by the store.
 */

import { centringTranslations } from "@/core/crystal/symmetry";
import type { Vec3 } from "@/core/math/types";
import type { StructureModel } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { RefinementParameter } from "@/core/refinement/types";
import { latticeCandidateLabel, type LatticeCandidate } from "@/core/magnetic/subgroupLattice";
import { isOverModulation, momentAlongAxes, momentMagnitude, OVER_MODULATION } from "@/core/magnetic/moment";

/** A residual peak the k-search may use (the panel's peak table row). */
export interface MagneticPeakView {
  /** The row number on the page (#n), d descending. */
  readonly n: number;
  readonly d: number;
  readonly sigmas?: number;
  /** A nuclear reflection it sits on, when it does (excluded from the search by default). */
  readonly near?: string;
  readonly included: boolean;
  readonly manual: boolean;
}

export interface KCandidateView {
  readonly k: Vec3;
  readonly label: string;
  /** Included peaks a satellite G ± k explains, of the total. */
  readonly matched: number;
  readonly total: number;
  /** RMS |Δd| over the matched peaks, Å. */
  readonly rmsd: number;
}

/** One magnetic space group of the little group of k (a conjugacy-class representative). */
export interface MagneticCandidateView {
  /** "G1", "G2", …: its place in the list for this k, the order the page shows. */
  readonly id: string;
  readonly symbol: string;
  readonly numbers?: string;
  /** The setting transformation when the group is named in a non-standard setting. */
  readonly setting?: string;
  /** What the label is not, where it is no magnetic space group (a two-arm k). */
  readonly note?: string;
  /** Index in the grey little group. */
  readonly index: number;
  readonly domains: number;
  /** A maximal group that carries a moment on the chosen ions: no candidate above it does (maximal by containment, at any index). */
  readonly maximal: boolean;
  /** Moment parameters the group's fit refines on the chosen ions, every split orbit counted (0: no moment there). */
  readonly momentParameters: number;
  /** The moments-only fit against the data, once ranked. */
  readonly fit?: {
    readonly status: "ok" | "failed" | "forbidden";
    readonly wR: number | null;
    readonly moments: readonly { readonly site: string; readonly muB: number }[];
    /** The chosen ions carrying the fitted moment, of all of them in the parent cell. */
    readonly coverage?: { readonly carrying: number; readonly total: number };
  };
}

export interface MomentView {
  readonly site: string;
  /** The split-orbit number when the group splits the site's orbit. */
  readonly orbit?: number;
  /** |M| in µB (Cartesian): of a moment with a sine part that k keeps, the largest over the modulation (`muBIs` says so). */
  readonly muB: number;
  readonly muBIs?: string;
  /** Components along the crystal axes (µB), whichever frame the model gives (momentAlongAxes). */
  readonly components: readonly number[];
}

export interface MagneticSelectionView {
  readonly id: string;
  readonly symbol: string;
  readonly parameters: readonly { readonly id: string; readonly label: string; readonly value: number; readonly tiedTo?: string }[];
  readonly moments: readonly MomentView[];
  /** The last moments-only fit of this group (fraction), null before one. */
  readonly fitAgreement: number | null;
  /**
   * That fit's rounds, where it ran as rounds (the powder page's refine_moments): how many, whether the moments
   * settled, and each amplitude's esd, with the scale's and the background's uncertainty in it (`esdIncludes`).
   */
  readonly fitRounds?: {
    readonly count: number; readonly settled: boolean; readonly lastShiftOverEsd: number; readonly esd: Readonly<Record<string, number>>; readonly esdIncludes: boolean;
    /** Amplitudes the fit left at 0 that the data do not require: held at 0, no esd (core/magnetic/momentsFit.ts). */
    readonly heldAtZero?: readonly string[];
    /** Amplitudes whose direction the data do not determine: no esd. */
    readonly undetermined?: readonly string[];
    /** What the zero-start test and the undetermined directions mean, one sentence each. */
    readonly notes?: readonly string[];
  };
}

export interface MagneticPanelState {
  readonly ions: readonly { readonly label: string; readonly element: string; readonly selected: boolean }[];
  /** The magnetic model applied to the calculated pattern (a loaded mCIF, a shown or continued model), or null. */
  readonly applied: { readonly kLabel: string; readonly group: string | null; readonly inCalc: boolean } | null;
  /** The residual the peaks are read from: the calculated pattern as it is ("calc"), or its nuclear part alone. */
  readonly residualFrom: "calc" | "nuclear";
  readonly peaks: readonly MagneticPeakView[];
  /** The last k-search, best first; null before one (or after the peaks changed). */
  readonly kSearch: readonly KCandidateView[] | null;
  readonly k: Vec3;
  /** What kind of k it is (commensurate or not, arms, how moments are parameterised). */
  readonly kDescription: string;
  /** Why the moments cannot be fitted at this k, or null. */
  readonly kUnsupported: string | null;
  readonly candidates: readonly MagneticCandidateView[];
  readonly selected: MagneticSelectionView | null;
  readonly ties: { readonly sameSite: boolean; readonly magnitudes: false | "element" | "all" };
  /** The nuclear-only wR (fraction) a candidate's fit is compared with. */
  readonly baselineAgreement: number | null;
  /** The ★: among the ranked groups within the noise of the best fit, the first top-down (none of the others contains it), then the lowest index and the fewest moment parameters. */
  readonly best: string | null;
  /** The ranked groups within the noise of the best fit (Hamilton's test where the fit reports χ²). */
  readonly withinNoise: readonly string[];
  /** The groups indistinguishable by powder from the ★: the same calculated pattern and wR to 1e-9 (an exact tie the ★ breaks by the ions carrying a moment). */
  readonly powderTwins: readonly string[];
  /** Moments can be fitted against the data on this page. */
  readonly canFit: boolean;
  /** The chosen model lets k refine with the moments (Continue with refineK). */
  readonly canRefineK: boolean;
}

export type MomentTies = MagneticPanelState["ties"];

export interface MagneticAgentHandle {
  readonly state: () => MagneticPanelState;
  /** Search k from the included residual peaks; shows the list on the page. `exclude` /
   *  `include` set peaks (by their number) out of or into the search first, as the
   *  peak table's check boxes do. */
  readonly searchK: (choice?: { readonly exclude?: readonly number[]; readonly include?: readonly number[]; readonly nuclearOnly?: boolean }) => readonly KCandidateView[];
  /** Set k (the group pick is dropped). */
  readonly setK: (k: Vec3) => void;
  readonly selectIons: (labels: readonly string[]) => void;
  readonly setTies: (ties: Partial<MomentTies>) => void;
  /** Fit every candidate that allows a moment (scope "open": the index sections open on the page), each from its seeds and `restarts` kicked starts (default RANK_RESTARTS), the best kept. */
  readonly rank: (scope: "open" | "all", restarts?: number) => Promise<void>;
  /** Choose a candidate by id; a ranked one starts from its fitted moments. */
  readonly choose: (id: string) => void;
  /** Fit the chosen group's moments, the nuclear model held; resolves to wR (fraction). */
  readonly refineMoments: () => Promise<number | null>;
  /** Show the chosen model on the refinement pattern (moments held), or clear it. */
  readonly apply: (show: boolean) => void;
  /** Hand the chosen model and its moment rows to the refinement page (and k, when it may refine). */
  readonly continueToRefinement: (refineK: boolean) => void;
}

/** The candidate list's id for the i-th representative (0-based), and back. */
export const candidateId = (i: number): string => `G${i + 1}`;
export function candidateIndex(id: string, count: number): number {
  const m = /^G(\d+)$/i.exec(id.trim());
  const i = m ? Number(m[1]) - 1 : -1;
  if (i < 0 || i >= count) throw new Error(`no magnetic group "${id}" for this k — the candidates are G1–G${count} (magnetic_state lists them)`);
  return i;
}

export function candidateView(
  rep: LatticeCandidate,
  i: number,
  momentParameters: number,
  maximal: boolean,
  fit?: {
    readonly status: "ok" | "failed" | "forbidden";
    readonly wR: number | null;
    readonly magnitudes: readonly { readonly label: string; readonly value: number }[];
    readonly coverage?: { readonly carrying: number; readonly total: number };
  },
): MagneticCandidateView {
  const label = latticeCandidateLabel(rep);
  return {
    id: candidateId(i),
    symbol: label.symbol,
    ...(label.numbers ? { numbers: label.numbers } : {}),
    ...(label.setting ? { setting: label.setting } : {}),
    ...(label.note ? { note: label.note } : {}),
    index: rep.index,
    domains: rep.domainCount,
    maximal,
    momentParameters,
    ...(fit ? { fit: { status: fit.status, wR: fit.wR, moments: fit.magnitudes.map((m) => ({ site: m.label, muB: m.value })), ...(fit.coverage ? { coverage: fit.coverage } : {}) } } : {}),
  };
}

export function momentViews(structure: StructureModel, magnetic: MagneticModel): MomentView[] {
  return magnetic.moments.map((m) => ({
    site: m.siteLabel,
    ...(m.orbitIndex !== undefined && m.orbitIndex > 1 ? { orbit: m.orbitIndex } : {}),
    // The largest |m| over the modulation (a helix's sine part too), over every phase.
    muB: momentMagnitude(structure.cell, m, magnetic.propagation[0], centringTranslations(structure.spaceGroup.operations)),
    ...(isOverModulation(m, magnetic.propagation[0], centringTranslations(structure.spaceGroup.operations)) ? { muBIs: OVER_MODULATION } : {}),
    components: [...momentAlongAxes(structure.cell, m).components],
  }));
}

export function selectionView(
  rep: LatticeCandidate,
  i: number,
  structure: StructureModel,
  params: readonly RefinementParameter[],
  values: Readonly<Record<string, number>>,
  applied: MagneticModel,
  fitAgreement: number | null,
  fitRounds?: MagneticSelectionView["fitRounds"],
): MagneticSelectionView {
  return {
    id: candidateId(i),
    symbol: latticeCandidateLabel(rep).symbol,
    parameters: params.map((p) => ({ id: p.id, label: p.label, value: values[p.id] ?? p.value, ...(p.expression ? { tiedTo: p.expression } : {}) })),
    moments: momentViews(structure, applied),
    fitAgreement,
    ...(fitAgreement !== null && fitRounds ? { fitRounds } : {}),
  };
}
