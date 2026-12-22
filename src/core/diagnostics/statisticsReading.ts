/**
 * A single crystal's data read in words before the model: the merge a
 * crystallographer quotes and its R_int, the Friedel coverage, the measured
 * absences, the intensity statistics and the merohedral twin laws' H-test.
 * reflection_statistics, get_state and the report quote the same merge from
 * here. What the page alone knows (a listing, the merged file, the model's own
 * Bijvoet differences) is passed in.
 */

import type { MergeStatistics } from "@/core/diffraction/merge";
import type { FriedelCoverage, IntensityStatistics, ReflectionStatistics } from "@/core/diagnostics/reflectionStatistics";
import type { TwinLawTest } from "@/core/diagnostics/twinLaws";
import { pct, sig } from "@/core/math/precision";

export interface QuotedMerge {
  readonly unique: number;
  readonly distinct?: number;
  readonly redundancy: number;
  readonly rInt: number;
  readonly rSigma: number;
}

/**
 * The merge a crystallographer quotes: in an acentric group the Friedel mates
 * kept apart and the absences left out, as SHELXL merges it (MERG 2); in a
 * centrosymmetric one, the Laue class.
 */
export const quotedMerge = (m: MergeStatistics): QuotedMerge => m.friedelApart ?? m;

/** The data hold repeats to compare: an R_int means something. */
export const hasRepeats = (m: QuotedMerge): boolean => m.redundancy > 1 + 1e-9;

/** Why data that hold nothing twice have no R_int: merged already, or, in batches, no reflection measured twice in one. */
export const nothingTwice = (m: MergeStatistics): string => (m.batches !== undefined ? "no reflection was measured twice in one batch" : "each reflection once: merged data");

/**
 * R_int as quoted (%), or why there is none: data holding each reflection once
 * (merged, or a refinement's listing) have no equivalents to compare. In an
 * acentric group each reflection's Friedel mate is another reflection: merged
 * in the Laue class, the Bijvoet pairs would differ by their anomalous signal,
 * which is no R_int. `modelBijvoet` is the model's own Bijvoet difference, as
 * an R_int would read it (null when the page cannot give it).
 */
export function rIntQuoted(m: MergeStatistics, modelBijvoet: () => number | null): number | string {
  const q = quotedMerge(m);
  if (hasRepeats(q)) return pct(q.rInt);
  if (!(m.friedelApart && hasRepeats(m))) return `n/a (${nothingTwice(m)})`;
  // What the Bijvoet pairs differ by: the anomalous signal the model gives them, and the measurements' noise. The model says which.
  const model = modelBijvoet();
  const which = model === null ? ""
    : model >= 0.5 * m.rInt ? `, mostly their anomalous signal (the model's own Bijvoet differences give ${pct(model)} %)`
      : `; the model's anomalous differences give ${pct(model)} %, so the rest is the measurements' disagreement`;
  return `n/a (each reflection once, its Friedel mate apart; merged with them the Bijvoet pairs differ by ${pct(m.rInt)} %${which})`;
}

/** The Laue-class R_int beside the quoted one, when they differ (an acentric group with repeats). */
export function rIntLaue(m: MergeStatistics): { readonly rIntLaue: number; readonly rIntNote: string } | null {
  if (!m.friedelApart || !hasRepeats(quotedMerge(m))) return null;
  return {
    rIntLaue: pct(m.rInt),
    rIntNote: "rInt keeps the Friedel mates apart and leaves the absences out, as SHELXL merges a non-centrosymmetric group and reports it; rIntLaue merges each reflection's Laue-class equivalents, the Friedel mates among them. The difference is what the mates differ by: the anomalous signal.",
  };
}

/** How many acentric reflections have their Friedel mate measured, and what that allows. */
export function friedelSentence(f: FriedelCoverage): string {
  if (f.centrosymmetric) return "centrosymmetric group: Friedel mates are equivalent; no absolute structure to determine";
  return `${f.withMate} of the ${f.unique - f.centric} acentric reflections unique under the point group have their Friedel mate measured (${pct(f.fraction)} %)${f.centric ? `; ${f.centric} more are centric (no Bijvoet pair)` : ""}${f.fraction < 0.2 ? ": the Friedel pairs were merged (or never measured) — the absolute structure cannot be determined from these data" : ""}`;
}

/** The reflections the group forbids that were measured, the strongest at ≥ 3σ, and how to read them. */
export function absencesView(a: ReflectionStatistics["absences"]): Record<string, unknown> | string {
  if (a.measured === 0) return "no reflection the space group forbids was measured (or the file left them out)";
  return {
    measured: a.measured,
    atThreeSigma: a.violated.length,
    strongest: a.violated.slice(0, 8).map((v) => `${v.h} ${v.k} ${v.l}${v.batch !== undefined ? ` in batch ${v.batch}` : ""} (d ${sig(v.d, 4)} Å, ${sig(v.iOverSigma, 3)}σ${v.ofAllowed !== undefined ? `, ${pct(v.ofAllowed)} % of the mean allowed intensity at that d` : ""})`),
    reading: "A few weak ones, at a small fraction of the allowed intensity, are what multiple diffraction (Renninger) gives in a good crystal, or λ/2; a whole class of strong ones questions the group.",
  };
}

/** ⟨|E² − 1|⟩ with what it is expected to be, against the group's centrosymmetry. */
export function intensityView(st: IntensityStatistics, centrosymmetric: boolean): Record<string, unknown> | string {
  if (!Number.isFinite(st.meanAbsE2Minus1)) return st.reading === "too few reflections in any one batch to read" ? st.reading : "too few reflections";
  if (!st.applies) return { meanAbsE2Minus1: sig(st.meanAbsE2Minus1, 3), reading: st.reading };
  return {
    meanAbsE2Minus1: sig(st.meanAbsE2Minus1, 3),
    fractionWeak: sig(st.fractionWeak, 3),
    reading: st.reading,
    expected: "0.968 centrosymmetric, 0.736 non-centrosymmetric, 0.541 for a perfect twin of a non-centrosymmetric crystal (each intensity the mean of two); E² < 0.1 for 24.8 % or 9.5 % of reflections",
    group: centrosymmetric ? "the space group is centrosymmetric" : "the space group is non-centrosymmetric",
    note: "From the measured intensities: strong extinction lowers the strong end, and the value with it.",
  };
}

/** The tools a surface has that the twin reading names. */
export interface TwinReadingTools {
  /** The tool that adds a twin law to the model (set_twin). */
  readonly twin?: string;
}

/** A law outside the two-domain H-test model: its fraction is withheld (the owner's decision, 2026-12-22). */
export const TWIN_FRACTION_UNAVAILABLE = "Twin fraction unavailable for this law under the two-domain H-test model.";

/** The likely twin is named only where its ⟨H⟩ is at most this share of the untwinned value: 0.30 acentric, 0.6·2/π ≈ 0.382 centric. */
export const TWIN_LINE = 0.6;
/** What reflection_statistics' `likely`, the record and the report say where no law reaches that line. */
export const NO_TWIN = "no law shows twinning";

/** A law's indices as the reading names it: "(h, k, l) → (k, h, −l)". */
const lawName = (l: TwinLawTest): string => `${l.indices.replace("h, k, l → ", "(h, k, l) → (")})`;
const names = (ls: readonly TwinLawTest[]): string => ls.map(lawName).join(", ");

/** Why the model does not hold, a sentence for each reason, beginning with the laws it is said of. */
function withheldWords(withheld: readonly TwinLawTest[]): string {
  const order = withheld.filter((l) => l.notTwoDomain?.includes("order"));
  const classOnly = withheld.filter((l) => !l.notTwoDomain?.includes("order"));
  return [
    ...(order.length > 0 ? [`For ${names(order)}, the law applied twice does not give an equivalent reflection, so a twin by ${order.length === 1 ? "it does" : "each does"} not exchange h and R·h: ⟨H⟩ is not ½ − α, and no fraction is read.`] : []),
    ...(classOnly.length > 0 ? [`For ${names(classOnly)}, a twin by ${classOnly.length === 1 ? "it" : "each"} exchanges h and R·h, but the law does not map the Laue class onto itself, so the pairs of the merged data do not keep the Laue symmetry under the twin: ⟨H⟩ is not ½ − α, and no fraction is read.`] : []),
  ].join(" ");
}

/** A law's entry: its pairs and ⟨H⟩ (where it has pairs), its α where the two-domain model holds, else the line that it is withheld. */
function lawEntry(l: TwinLawTest): Record<string, unknown> {
  const base = { law: l.matrix, indices: l.indices, pairs: l.pairs, ...(l.pairs > 0 ? { meanH: sig(l.meanH, 3) } : {}) };
  const few = l.pairs > 0 && l.pairs < MIN_TWIN_PAIRS ? { note: "too few pairs to tell" } : {};
  if (!l.twoDomain) return { ...base, alpha: TWIN_FRACTION_UNAVAILABLE, ...few };
  if (l.pairs > 0) return { ...base, alpha: sig(l.alpha, 3), ...few };
  return { ...base, alpha: l.pairsAcrossBatches ? `no ${l.distribution} pair (h, R·h) measured above 3σ in one batch: ${l.pairsAcrossBatches} pair${l.pairsAcrossBatches === 1 ? " has its" : "s have their"} two sides in different batches, whose scales can differ, so the test does not compare them` : `no ${l.distribution} pair (h, R·h) measured above 3σ: the test has nothing to read for this law` };
}

/**
 * The lattice's merohedral twin laws with Yeates' H-test of each, the likely
 * twin first: every law with its pairs and ⟨H⟩, α where the two-domain model
 * holds, and the likely twin named, the law with the lowest ⟨H⟩ (the owner's
 * decision, 2026-12-22), whether its α is read or withheld.
 */
export function twinLawsView(laws: readonly TwinLawTest[], tools: TwinReadingTools = {}): Record<string, unknown> | string {
  if (laws.length === 0) return "none: the lattice holds no symmetry beyond the Laue class, so no merohedral twin (a pseudo-merohedral one needs a cell that nearly holds more)";
  const twin = tools.twin ?? "a twin law in the model";
  const withheld = laws.filter((l) => !l.twoDomain);
  const kept = laws.filter((l) => l.twoDomain);
  const untwinned = laws[0]!.distribution === "centric" ? 2 / Math.PI : 0.5;
  const line = TWIN_LINE * untwinned;
  // The likely twin (the owner's decisions, 2026-12-22): the lowest ⟨H⟩ among the laws with MIN_TWIN_PAIRS pairs or more, named only
  // at 60 % of the untwinned value or below; the laws tied with it (a law and its inverse pair the same classes) named with it.
  const counted = laws.filter((l) => l.pairs >= MIN_TWIN_PAIRS);
  const lowest = counted[0] ?? null;
  const likelyLaws = lowest && lowest.meanH <= line ? counted.filter((l) => sameH(l.meanH, lowest.meanH)) : [];
  const likely = likelyLaws[0] ?? null;
  const both = likelyLaws.length > 1 ? `${likelyLaws.map(lawName).join(" or ")} (the H-test cannot tell them apart)` : likely ? lawName(likely) : "";
  const pairsOf = (l: TwinLawTest): string => `${l.pairs} pair${l.pairs === 1 ? "" : "s"}`;
  const likelyWords = likely
    ? likely.twoDomain
      ? ` The likely twin, the law with the lowest ⟨H⟩: ${both}, ⟨H⟩ ${atLine(likely.meanH, line)[0]} over ${pairsOf(likely)}, α ${sig(likely.alpha, 3)}.`
      : ` The likely twin, the law with the lowest ⟨H⟩: ${both}, ⟨H⟩ ${atLine(likely.meanH, line)[0]} over ${pairsOf(likely)}; its α is not read (below), so refine its fraction with ${twin}.`
    : lowest
      ? ` No law shows twinning: the lowest ⟨H⟩ over ${MIN_TWIN_PAIRS} pairs or more, ${atLine(lowest.meanH, line)[0]} for ${lawName(lowest)}, is above 60 % of the untwinned value (${atLine(lowest.meanH, line)[1]}).`
      : laws.some((l) => l.pairs > 0)
        ? ` No law shows twinning: no law has the ${MIN_TWIN_PAIRS} pairs it takes to tell.`
        : "";
  const few = laws.filter((l) => l.pairs > 0 && l.pairs < MIN_TWIN_PAIRS);
  const fewWords = few.length > 0 ? ` ${names(few)} ${few.length === 1 ? "has" : "have"} fewer than ${MIN_TWIN_PAIRS} pairs: too few pairs to tell.` : "";
  const higher = laws.filter((l) => lawOrder(l.matrix) > 2);
  const higherWords = higher.length > 0 ? ` ${HIGHER_ORDER_LINE(names(higher), higher.length)}` : "";
  const formula = kept.length === 0
    ? ""
    : ` For ${kept.length === laws.length ? "every law here" : names(kept)}, a twin of fraction α gives ⟨H⟩ = ${laws[0]!.distribution === "centric" ? "(2/π)(1 − 2α) — the group is centrosymmetric, so every reflection is centric and I₁/(I₁ + I₂) follows the arcsine law" : "½ − α over the acentric pairs"}.`;
  return {
    laws: laws.map(lawEntry),
    ...(likely
      ? { likely: { indices: likely.indices, ...(likelyLaws.length > 1 ? { tiedWith: likelyLaws.slice(1).map((l) => l.indices) } : {}), meanH: sig(likely.meanH, 3), pairs: likely.pairs, ...(likely.twoDomain ? { alpha: sig(likely.alpha, 3) } : { alpha: TWIN_FRACTION_UNAVAILABLE }) } }
      : laws.some((l) => l.pairs > 0) ? { likely: NO_TWIN } : {}),
    reading: `Yeates' H-test, before any model: over the pairs (h, R·h) both measured above 3σ, ⟨H⟩ = ⟨|I₁ − I₂|/(I₁ + I₂)⟩, ${laws[0]!.distribution === "centric" ? "2/π" : "½"} untwinned and lower the more a law twins the crystal; the laws are listed by it, the lowest first. A likely twin is named at 60 % of the untwinned value or below, from a law with ${MIN_TWIN_PAIRS} pairs or more.${formula}${likelyWords}${fewWords} A law with ⟨H⟩ well below the others' twins the crystal: ${tools.twin ? `${tools.twin} with it` : "add it to the model"}, and refine its fraction.${kept.length > 0 ? " The test's α is an estimate, and on weak data a high one: keeping only the pairs both above 3σ drops those with one weak member, which raises α, so with few pairs an untwinned crystal can read 0.1–0.3 (the refined fraction decides). A perfect twin by one law leaves the others near α ≈ 0.12 (each intensity then the mean of two), and pseudo-symmetry raises every α; all near 0: no merohedral twin." : ""}${higherWords}${withheld.length > 0 ? ` ${withheldWords(withheld)}` : ""}`,
  };
}

/** The fewest pairs a law needs for the H-test to name it the likely twin (the owner's decision, 2026-12-22); fewer: too few to tell. */
export const MIN_TWIN_PAIRS = 20;

/** Two ⟨H⟩ the same, within 10⁻⁹ relative: a law and its inverse pair the same classes, summed in another order. */
const sameH = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** A law's order: the least n with Rⁿ = 1. */
function lawOrder(r: readonly (readonly number[])[]): number {
  let p = r.map((row) => [...row]);
  for (let n = 1; n <= 6; n++) {
    if (p.every((row, i) => row.every((v, j) => v === (i === j ? 1 : 0)))) return n;
    p = p.map((row) => [0, 1, 2].map((j) => row[0]! * r[0]![j]! + row[1]! * r[1]![j]! + row[2]! * r[2]![j]!));
  }
  return 7;
}

/** The line on laws of order 3, 4 or 6 (the owner's decision, 2026-12-22), wherever one is listed. */
export const HIGHER_ORDER_LINE = (laws: string, n: number): string =>
  `${laws} ${n === 1 ? "is a law" : "are laws"} of order 3, 4 or 6: ${n === 1 ? "its" : "their"} ⟨H⟩ is not on the two-fold scale, so a twin by ${n === 1 ? "it" : "one"} can read as weaker, or a two-fold can be named in its place; refining the candidate laws (set_twin) decides.`;

/** ⟨H⟩ and the line, with figures enough that the comparison reads true (0.30004 is not "0.3 … above 0.3"). */
function atLine(h: number, line: number): [string, string] {
  for (let n = 3; n <= 12; n++) {
    const [a, b] = [Number(h.toPrecision(n)), Number(line.toPrecision(n))];
    if ((h > line) === (a > b) && (h === line) === (a === b)) return [String(a), String(b)];
  }
  return [String(h), String(line)];
}
