/**
 * The Agent tools of the powder page's magnetic analysis step: each one a
 * change of the step's store, the one the panel renders, through its handle
 * (magneticPort.ts). The step's
 * method is the magnetic-analysis skill: the nuclear structure refined first,
 * k from the peaks the nuclear model leaves, the magnetic groups of the
 * little group of k top-down, the moments fitted, then nuclear and magnetic
 * refined together on the refinement step.
 */

import { RANK_RESTARTS } from "@/core/magnetic/momentRestarts";
import type { Vec3 } from "@/core/math/types";
import type { PowderAgentPort } from "@/agent/port";
import { liveTool, type MagneticChangeTool } from "@/agent/tools";
import type { MagneticAgentHandle, MagneticCandidateView, MagneticPanelState } from "@/agent/magneticPort";
import { leftOutView, pct, sig, type ChangeResult } from "@/agent/liveCommon";
import { change, nothing, type Plans } from "@/agent/pages/plans";
import { PEAK_CRITERIA } from "@/app/magneticStep";
import { k0MagneticHint } from "@/core/diagnostics/assessment";

/* eslint-disable @typescript-eslint/no-explicit-any -- inputs are validated against the spec's zod schema before a handler runs */
type Input = any;

/** A tool of the magnetic step (its definition says so). */
export const isMagneticTool = (name: string): boolean => !!liveTool(name)?.magneticStep;

function handleOf(port: PowderAgentPort): MagneticAgentHandle {
  const h = port.magnetic?.();
  if (!h) throw new Error("the magnetic analysis step is not available: load a structure with magnetic ions and a powder pattern");
  return h;
}

/** A data bank the instrument file has no bank for holds every fit to the data (app/bankFollow.ts), as does a reflection list past the limit (app/reflectionLimit.ts): refused with the page's reason. */
function refuseWhileHeld(port: PowderAgentPort): void {
  const s = port.state();
  const held = s.reflectionLimit ?? s.instrumentNotes?.refineHeld;
  if (held) throw new Error(held);
}

/** The fraction glyphs a k label prints (kSearch.ts kLabel), as fractions. */
const K_GLYPH: Readonly<Record<string, string>> = { "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅙": "1/6", "⅚": "5/6" };

/** A k component as written: a number, or a fraction such as "1/2" — and whatever a k label prints ("−¼", "⅔", "4/3"). */
export function kComponent(v: number | string): number {
  if (typeof v === "number") return v;
  const t = v.trim().replace(/[−–]/g, "-").replace(/[½⅓⅔¼¾⅙⅚]/g, (g) => K_GLYPH[g]!);
  const frac = /^(-?\d+)\s*\/\s*(\d+)$/.exec(t);
  const x = frac ? Number(frac[1]) / Number(frac[2]) : Number(t);
  if (!Number.isFinite(x)) throw new Error(`"${v}" is not a k component (a number or a fraction such as 1/2)`);
  return x;
}

/** How simple a k is: its largest denominator, then how many components are not zero (lower is simpler). */
export function simplicity(k: readonly number[]): number {
  const den = (x: number): number => {
    for (const d of [1, 2, 3, 4, 6, 8, 12]) if (Math.abs(x * d - Math.round(x * d)) < 1e-6) return d;
    return 99;
  };
  return 10 * Math.max(...k.map(den)) + k.filter((x) => Math.abs(x) > 1e-9).length;
}

export const kText = (k: Vec3): string => `(${k.map((c) => (Math.abs(c) < 1e-12 ? "0" : sig(c, 4))).join(", ")})`;

function candidateRow(c: MagneticCandidateView): Record<string, unknown> {
  return {
    id: c.id,
    group: c.symbol,
    ...(c.numbers ? { numbers: c.numbers } : {}),
    ...(c.setting ? { setting: c.setting } : {}),
    ...(c.note ? { note: c.note } : {}),
    index: c.index,
    ...(c.maximal ? { maximal: true } : {}),
    domains: c.domains,
    momentComponents: c.momentParameters,
    ...(c.fit ? { fit: c.fit.status === "ok" ? { wR: c.fit.wR !== null ? pct(c.fit.wR) : null, moments: c.fit.moments.map((m) => `${m.site} ${sig(m.muB, 3)} µB`) } : c.fit.status } : {}),
  };
}


/**
 * The magnetic analysis's own next step, from where the step stands: the
 * peaks, the k-search, k, the groups ranked, one chosen, its moments fitted.
 * On the magnetic step this order comes before the powder stages (a model
 * that read only get_state's powder checklist went back to the fit range).
 */
export function magneticNext(s: MagneticPanelState): string {
  // A loaded model explains its own peaks in the residual: whether k is right is asked of the nuclear-only residual.
  if (s.applied && s.residualFrom === "calc" && !s.kSearch && !s.peaks.some((p) => p.included)) {
    return `a magnetic model is applied (k = ${s.applied.kLabel}${s.applied.group ? `, ${s.applied.group}` : ""})${s.applied.inCalc ? " and its moments are in the calculated pattern, so its peaks leave no residual" : ", but its moments put no intensity in the calculated pattern"}: to check k, search_propagation_vector with nuclearOnly true (the residual of the nuclear model alone)`;
  }
  if (!s.peaks.some((p) => p.included)) {
    const k0 = k0Peaks(s);
    if (k0) {
      return `no residual peak is used for the k-search, and the strong ones sit on nuclear reflections, most of their excess at large d (#${k0.join(", #")}): on neutron data that is the k = 0 signature, magnetic intensity on the nuclear lines (find_unexplained_peaks' k0Magnetic). Include them (search_propagation_vector include [${k0.join(", ")}]) or set_propagation_vector [0, 0, 0], then rank_magnetic_groups (at k = 0 the scale refines with the moments). Hold the B's and positions until the moments are in: refined against the nuclear model alone they take up the magnetic intensity`;
    }
    return "no residual peak is used for the k-search: include the magnetic peaks (search_propagation_vector `include`), or the nuclear fit leaves none and there is nothing magnetic to find";
  }
  if (!s.kSearch) return "search_propagation_vector: the k that indexes the residual peaks";
  if (!s.selected) return s.best === null
    ? "set_propagation_vector to the k the search supports (the simplest of equal fits), then rank_magnetic_groups"
    : `choose_magnetic_group (the ranking's best: ${s.best}), then refine_moments`;
  if (s.selected.fitAgreement === null) return "refine_moments: fit the chosen group's moments (the nuclear structure held; the scale and the background re-refined with the magnetic model)";
  const fitted = s.selected.fitRounds && !s.selected.fitRounds.settled ? `the moments fit did not settle (${roundsText(s.selected.fitRounds)}): tie or hold the component the data do not determine, or refine_moments again; then` : "the moments are fitted:";
  return `${fitted} continue_magnetic_refinement puts them on the refinement step; report the group, k and the moments with what the powder cannot tell`;
}

/** A moments fit's rounds in words: "settled in 4 rounds", "not settled after 10 rounds, a moment still moved by 0.12 esd". */
export function roundsText(r: NonNullable<NonNullable<MagneticPanelState["selected"]>["fitRounds"]>): string {
  const n = `${r.count} round${r.count === 1 ? "" : "s"}`;
  return r.settled ? `settled in ${n}` : `not settled after ${n}, a moment still moved by ${sig(r.lastShiftOverEsd, 2)} esd`;
}

/**
 * The k = 0 signature in the step's peak table: no peak is included, and the
 * ones left out only for sitting on a nuclear reflection (5σ or more) carry
 * most of their excess at large d (k0MagneticHint's rule). Their row numbers,
 * or null.
 */
export function k0Peaks(s: MagneticPanelState): number[] | null {
  if (s.peaks.some((p) => p.included)) return null;
  const onNuclear = s.peaks.filter((p) => !p.manual && p.near !== undefined && (p.sigmas === undefined || p.sigmas >= PEAK_CRITERIA.minSig));
  // The step exists for magnetic ions; neutron data is the reading's premise (the text says so).
  return k0MagneticHint(true, onNuclear.map((p) => ({ d: p.d, ...(p.sigmas !== undefined ? { significance: p.sigmas } : {}) }))) ? onNuclear.map((p) => p.n) : null;
}

/** An amplitude's esd after its value, " ± 0.010"; nothing without one. */
const esdText = (esd: number | undefined): string => (esd !== undefined && esd > 0 ? ` ± ${sig(esd, 2)}` : "");

/** Why an amplitude has no esd after the moments fit (core/magnetic/momentsFit.ts): held at 0, or its direction not determined; nothing otherwise. */
const amplitudeStatus = (rounds: NonNullable<MagneticPanelState["selected"]>["fitRounds"], id: string): string =>
  rounds?.undetermined?.includes(id) ? " (direction not determined)" : rounds?.heldAtZero?.includes(id) ? " (held at 0: not required by the data)" : "";

/** The step as the model reads it: compact, the candidates that can carry a moment first. */
export function magneticView(s: MagneticPanelState): Record<string, unknown> {
  const carrying = s.candidates.filter((c) => c.momentParameters > 0);
  const peak = (p: MagneticPanelState["peaks"][number]): Record<string, unknown> => ({
    n: p.n,
    d: sig(p.d, 5),
    ...(p.sigmas !== undefined ? { sigmas: sig(p.sigmas, 3) } : {}),
    ...(p.near ? { near: p.near } : {}),
    ...(p.manual ? { manual: true } : {}),
  });
  // The included peaks whole; of the rest (below 5σ, or on a nuclear
  // reflection) the strongest few and a count: a TOF pattern's low-Q noise
  // can list two dozen 3σ bumps.
  const included = s.peaks.filter((p) => p.included);
  const excluded = s.peaks.filter((p) => !p.included).sort((a, b) => (b.sigmas ?? 0) - (a.sigmas ?? 0));
  return {
    next: magneticNext(s),
    ions: s.ions.map((i) => `${i.label} (${i.element})${i.selected ? " ✓" : ""}`),
    ...(s.applied
      ? {
        appliedModel: {
          k: s.applied.kLabel,
          ...(s.applied.group ? { group: s.applied.group } : {}),
          momentsInCalc: s.applied.inCalc,
          residualPeaksFrom: s.residualFrom === "nuclear" ? "the nuclear model alone" : "nuclear + this model",
        },
      }
      : {}),
    residualPeaks: {
      usedByKSearch: included.map(peak),
      ...(excluded.length > 0 ? { notUsed: `${excluded.length} (below 5σ, or on a nuclear reflection)`, strongestNotUsed: excluded.slice(0, 5).map(peak) } : {}),
    },
    ...(s.kSearch ? { kSearch: s.kSearch.map((c) => ({ k: c.label, matched: `${c.matched}/${c.total}`, rmsd: sig(c.rmsd, 3) })) } : {}),
    k: kText(s.k),
    kKind: s.kDescription,
    ...(s.kUnsupported ? { kUnsupported: s.kUnsupported } : {}),
    candidates: `${s.candidates.length} magnetic groups for this k, ${carrying.length} allowing a moment on the chosen ions`,
    groups: carrying.slice(0, 24).map(candidateRow),
    ...(s.best ? { best: s.best } : {}),
    ...(s.selected
      ? {
        chosen: {
          id: s.selected.id,
          group: s.selected.symbol,
          parameters: s.selected.parameters.map((p) => `${p.id} = ${sig(p.value, 4)}${esdText(s.selected!.fitRounds?.esd[p.id])}${amplitudeStatus(s.selected!.fitRounds, p.id)}${p.tiedTo ? ` (= ${p.tiedTo})` : ""}`),
          moments: s.selected.moments.map((m) => `${m.site}${m.orbit ? `#${m.orbit}` : ""}: ${sig(m.muB, 3)} µB`),
          ...(s.selected.fitAgreement !== null ? { momentsFitWR: pct(s.selected.fitAgreement) } : {}),
          ...(s.selected.fitRounds ? { momentsFit: `${roundsText(s.selected.fitRounds)}${s.selected.fitRounds.esdIncludes ? "; the esds include the scale and the background" : s.selected.fitRounds.undetermined ? "; the esds are of the moments alone (a direction among the moments is not determined)" : "; the esds are of the moments alone (the data do not separate them from the scale and the background)"}${(s.selected.fitRounds.notes ?? []).length > 0 ? `. ${s.selected.fitRounds.notes!.join(" ")}` : ""}` } : {}),
        },
      }
      : {}),
    ties: { sameSite: s.ties.sameSite, magnitudes: s.ties.magnitudes || "off" },
    ...(s.baselineAgreement !== null ? { nuclearOnlyWR: pct(s.baselineAgreement) } : {}),
    canFitMoments: s.canFit,
    canRefineK: s.canRefineK,
  };
}

/**
 * Run a read tool on the magnetic step. Its handle is the step's own, one
 * object for the panel's life (app/magneticStep.ts), so it reads the step as it
 * is, after an await too (the ranking fits each group).
 */
export async function readMagneticTool(name: string, input: Input, port: PowderAgentPort): Promise<unknown> {
  const h = handleOf(port);
  switch (name) {
    case "magnetic_state":
      return { ...magneticView(h.state()), ...leftOutView(port.state()) };
    case "search_propagation_vector": {
      const found = h.searchK({
        ...(Array.isArray(input.exclude) ? { exclude: input.exclude as number[] } : {}),
        ...(Array.isArray(input.include) ? { include: input.include as number[] } : {}),
        ...(typeof input.nuclearOnly === "boolean" ? { nuclearOnly: input.nuclearOnly } : {}),
      });
      port.openStep?.(1);
      const all = found.filter((c) => c.matched === c.total);
      const simplest = [...all].sort((a, b) => simplicity(a.k) - simplicity(b.k))[0];
      return {
        candidates: found.map((c) => ({ k: c.label, components: c.k, matched: `${c.matched}/${c.total}`, rmsd: sig(c.rmsd, 3) })),
        ...(simplest ? { simplest: simplest.label } : {}),
        reading: found.length === 0
          ? "No commensurate k (denominators 2, 3, 4, 6) puts satellites on the included peaks."
          : all.length === 0
            ? `No k explains every included peak; the best, ${found[0]!.label}, explains ${found[0]!.matched} of ${found[0]!.total}. Check the peaks it misses: an impurity's lines fit no k.`
            : all.length === 1
              ? `k = ${all[0]!.label} explains every included peak (${all[0]!.total}). Set it with set_propagation_vector.`
              : `${all.length} k explain every included peak (${all.length > 4 ? `${all.slice(0, 4).map((c) => c.label).join(", ")}, …` : all.map((c) => c.label).join(", ")}): with ${all[0]!.total} peaks the search alone cannot decide. The simplest is k = ${simplest!.label} (fewest and smallest fractions), the usual first choice; if no magnetic group fits there, try the next, and say the k is not unique.`,
      };
    }
    case "rank_magnetic_groups": {
      refuseWhileHeld(port);
      const scope = (input.scope as "open" | "all" | undefined) ?? "open";
      port.openStep?.(1);
      const restarts = typeof input.restarts === "number" ? input.restarts : RANK_RESTARTS;
      await h.rank(scope, restarts);
      return { ranked: scope, restarts, ...rankView(h.state()), ...leftOutView(port.state()) };
    }
    default:
      throw new Error(`${name} is not a magnetic read tool`);
  }
}

/** A fitted group's moments and the chosen ions they sit on: "Mn1#2 3.54 µB on 3 of the 6 Mn1 ions, none on the others". */
function momentPattern(c: MagneticCandidateView, ions: string): string {
  const moments = (c.fit?.moments ?? []).map((m) => `${m.site} ${sig(m.muB, 3)} µB`).join(", ");
  const cov = c.fit?.coverage;
  if (!cov || cov.total === 0) return moments;
  return cov.carrying === cov.total
    ? `${moments} on all ${cov.total} ${ions} ions`
    : `${moments} on ${cov.carrying} of the ${cov.total} ${ions} ions, none on the others`;
}

function rankView(s: MagneticPanelState): Record<string, unknown> {
  const fitted = s.candidates.filter((c) => c.fit).sort((a, b) => (a.fit!.wR ?? Infinity) - (b.fit!.wR ?? Infinity));
  // The ★ order puts the groups within the noise first; within them the ranking's own order.
  const byId = new Map(s.candidates.map((c) => [c.id, c]));
  const best = s.best ? byId.get(s.best) : undefined;
  const twins = s.powderTwins.map((id) => byId.get(id)).filter((c): c is MagneticCandidateView => !!c);
  const ions = s.ions.filter((i) => i.selected).map((i) => i.label).join(", ") || "magnetic";
  const covered = (c: MagneticCandidateView): number => (c.fit?.coverage && c.fit.coverage.total > 0 ? c.fit.coverage.carrying / c.fit.coverage.total : 0);
  const noiseLine = s.withinNoise.length > 1
    ? `${s.withinNoise.length} groups fit within the noise of the best (${s.withinNoise.join(", ")}: a group with more moment parameters must lower χ² beyond the noise, Hamilton's test at 5 %)`
    : "";
  let reading: string;
  if (!s.best) reading = "No candidate could be fitted.";
  else if (best && twins.length > 0) {
    const why = twins.every((t) => covered(best) > covered(t))
      ? covered(best) === 1 ? `the one with a moment on every ${ions} ion` : `the one with a moment on more of the ${ions} ions`
      : "the first in the list";
    reading = `${noiseLine}. ${[s.best, ...twins.map((t) => t.id)].join(" and ")} are indistinguishable by powder: ${twins.map((t) => `${t.id} ${t.symbol} (${momentPattern(t, ions)})`).join("; ")} ${twins.length === 1 ? "gives" : "give"} the same calculated pattern as ${s.best} ${best.symbol} (${momentPattern(best, ions)}), to 1e-9, so no powder data can choose between them. The ★ is ${s.best}, ${why}. Name both when you report the structure, and choose ${s.best} unless other data (a single crystal, the physics of the ions) say otherwise.`;
  } else {
    reading = `${noiseLine ? `${noiseLine}, and ${s.best} is the maximal one with the fewest moment parameters among them.` : `${s.best} fits best, beyond the noise of every other group.`} A powder often cannot tell several groups apart: say which fit within the noise of the best, and choose ${s.best} unless the data say otherwise.`;
  }
  return {
    groups: fitted.map(candidateRow),
    ...(s.best ? { best: s.best } : {}),
    ...(s.withinNoise.length ? { withinNoise: s.withinNoise } : {}),
    ...(twins.length ? { indistinguishableByPowder: twins.map((t) => ({ id: t.id, group: t.symbol, moments: momentPattern(t, ions) })) } : {}),
    ...(s.baselineAgreement !== null ? { nuclearOnlyWR: pct(s.baselineAgreement) } : {}),
    reading,
  };
}

/** A change on the step, through its handle (one for the step's life), with the step's tab open. */
function onStep(port: PowderAgentPort, make: (h: MagneticAgentHandle) => ChangeResult | Promise<ChangeResult>): () => ChangeResult | Promise<ChangeResult> {
  return () => {
    const h = handleOf(port);
    port.openStep?.(1);
    return make(h);
  };
}

/**
 * The step's changes, one plan each (pages/plans.ts), on the powder page's
 * table (powderTools.ts): what the approval card says, read off the step as
 * it stands, and the change through the step's store.
 */
export const MAGNETIC_PLANS: Pick<Plans<PowderAgentPort>, MagneticChangeTool> = {
  set_propagation_vector: (input, _s, port) => {
    const now = handleOf(port).state().k;
    const k = input.k.map(kComponent);
    if (k.every((c, i) => Math.abs(c - now[i]!) < 1e-9)) return nothing(`k is already ${kText(now)}`);
    return change(`Propagation vector ${kText(now)} → ${kText(k as unknown as Vec3)}`, onStep(port, (h) => {
      h.setK([k[0]!, k[1]!, k[2]!]);
      return undefined;
    }));
  },
  select_magnetic_ions: (input, _s, port) => {
    const want = new Set(input.sites);
    const have = new Set(handleOf(port).state().ions.filter((i) => i.selected).map((i) => i.label));
    if (want.size === have.size && [...want].every((l) => have.has(l))) return nothing("those ions are already the chosen ones");
    return change(`Magnetic ions: ${input.sites.join(", ")}`, onStep(port, (h) => {
      h.selectIons(input.sites);
      return undefined;
    }));
  },
  set_moment_ties: (input, _s, port) => {
    if (input.sameSite === undefined && input.magnitudes === undefined) throw new Error("pass `sameSite`, `magnitudes`, or both");
    const { ties } = handleOf(port).state();
    const same = input.sameSite === undefined || input.sameSite === ties.sameSite;
    const mags = input.magnitudes === undefined || (input.magnitudes === "off" ? ties.magnitudes === false : input.magnitudes === ties.magnitudes);
    if (same && mags) return nothing("the moment ties are already set so");
    const preview = [
      ...(input.sameSite !== undefined ? [`same-site moments ${input.sameSite ? "tied" : "independent"}`] : []),
      ...(input.magnitudes !== undefined ? [`|M| tie ${input.magnitudes}`] : []),
    ].join(" · ");
    return change(preview, onStep(port, (h) => {
      h.setTies({
        ...(input.sameSite !== undefined ? { sameSite: input.sameSite } : {}),
        ...(input.magnitudes !== undefined ? { magnitudes: input.magnitudes === "off" ? false : input.magnitudes } : {}),
      });
      return undefined;
    }));
  },
  choose_magnetic_group: (input, _s, port) => {
    const s = handleOf(port).state();
    const id = input.id.trim().toUpperCase();
    if (s.selected?.id === id) return nothing(`${s.selected.id} is already chosen`);
    const c = s.candidates.find((x) => x.id === id);
    return change(`Magnetic group ${input.id}${c ? ` (${c.symbol}, index ${c.index})` : ""}`, onStep(port, (h) => {
      h.choose(input.id);
      return undefined;
    }));
  },
  refine_moments: (_input, _s, port) => {
    refuseWhileHeld(port);
    const { selected } = handleOf(port).state();
    const preview = selected ? `Fit the moments of ${selected.symbol} (${selected.parameters.length} amplitude${selected.parameters.length === 1 ? "" : "s"}), nuclear structure held, scale and background re-refined` : "Fit the moments";
    return change(preview, onStep(port, async (h) => {
      const wR = await h.refineMoments();
      if (wR === null) return "The moments fit did not run.";
      const rounds = h.state().selected?.fitRounds;
      return rounds
        ? `Moments fitted, ${roundsText(rounds)}: wR ${pct(wR)}%. The page's scale and background rows hold the re-refined values.${(rounds.notes ?? []).map((n) => ` ${n}`).join("")}`
        : `Moments fitted: wR ${pct(wR)}%.`;
    }));
  },
  show_magnetic_model: (input, _s, port) => {
    const { selected } = handleOf(port).state();
    const preview = input.show === false ? "Remove the magnetic model from the refinement pattern" : `Show ${selected?.symbol ?? "the chosen model"} on the refinement pattern, moments held`;
    return change(preview, onStep(port, (h) => {
      h.apply(input.show !== false);
      return undefined;
    }));
  },
  continue_magnetic_refinement: (input, _s, port) => {
    const { selected } = handleOf(port).state();
    // The refinement step is where it goes: the step's tab is not opened.
    return change(`Add ${selected?.symbol ?? "the chosen model"}'s moment rows${input.refineK ? " and k" : ""} to the refinement page`, () => {
      handleOf(port).continueToRefinement(!!input.refineK);
      return "The model's moment rows are on the refinement page, free; refine there fits nuclear and magnetic together.";
    });
  },
};

/** What the step shows after a change, for the outcome, with the points left out of the fit where the tool's definition asks for them. */
export function magneticOutcome(name: string, port: PowderAgentPort): Record<string, unknown> {
  const h = port.magnetic?.();
  if (!h) return {};
  return { ...stepOutcome(name, h.state()), ...(liveTool(name)?.saysPointsLeftOut ? leftOutView(port.state()) : {}) };
}

function stepOutcome(name: string, state: MagneticPanelState): Record<string, unknown> {
  if (name === "continue_magnetic_refinement") return {};
  const v = magneticView(state);
  if (name === "refine_moments" || name === "choose_magnetic_group") return { chosen: v.chosen ?? null, ...(v.nuclearOnlyWR !== undefined ? { nuclearOnlyWR: v.nuclearOnlyWR } : {}) };
  if (name === "set_propagation_vector" || name === "select_magnetic_ions" || name === "set_moment_ties") return { k: v.k, kKind: v.kKind, candidates: v.candidates, groups: v.groups };
  return {};
}
