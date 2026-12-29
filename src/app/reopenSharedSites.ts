import type { AtomSite, StructureModel, TakenAsOneSite } from "@/core/crystal/types";
import { almostEqualFractional } from "@/core/crystal/symmetry";
import { invertedModel } from "@/core/crystal/inversion";
import { withinDistance } from "@/core/crystal/unitCell";
import type { Vec3 } from "@/core/math/types";
import { momentGroupLabel, momentRowId, momentRowLabel } from "@/core/magnetic/momentModel";
import { momentBindingKey, type MagneticModel } from "@/core/magnetic/types";
import type { RefinementState, Workspace } from "@/core/project/types";
import { isRecord } from "@/core/project/validate";
import { isUserTie, savedTie, withCurrentTies } from "@/core/refinement/constraints";
import type { ParameterBinding, RefinementParameter } from "@/core/refinement/types";
import { applyParameters } from "@/core/workflow/apply";
import { siteSumConstraints } from "@/core/workflow/structureRefinement";

/** Atoms this close (Å) keep a shared moment or spin. The owner's judgment (2026-12-26): two whole atoms cannot sit so close.
 * A split site is the exception, and is then not reported. */
const ONE_MOMENT_DISTANCE = 0.2;

/** The old test accepted every gap over one cell, even a cell and a quarter. */
function mistakenPair(a: AtomSite, b: AtomSite): boolean {
  return a.position.every((x, i) => {
    const d = Math.abs(x - b.position[i]!);
    return Math.min(d, 1 - d) <= 1e-3;
  }) && !almostEqualFractional(a.position, b.position, 1e-3);
}

/** momentModel writes each unit as "Fe1+2" (Fe1 and two more), optionally
 * followed by an orbit number. Its bindings are consecutive, even when the
 * amplitude belongs to another unit. A magnitude tie alone is not a site. */
function tiedMomentGroups(label: string, bound: AtomSite[], sites: ReadonlyMap<string, AtomSite>): AtomSite[][] {
  const [head, partners] = label.split(" =|M| ");
  if (!head || !partners) return [];
  const reference = head.replace(/ M(?: \d+)?(?: cos| amp)? \([^()]*\)$/, "");
  const units = new Set([reference, ...partners.split(", ")].map((name) =>
    sites.has(name) ? name : name.replace(/ orbit \d+$/, ""),
  ));
  // A generated name takes precedence over a literal label. A name that
  // could be either only decides the size if it is the sole candidate.
  const generated = new Map<string, number>();
  const possible = new Map<string, number>();
  for (const name of units) {
    const extra = /^(.*)\+(\d+)$/.exec(name);
    if (!extra || !sites.has(extra[1]!)) {
      if (!sites.has(name)) return [];
      continue;
    }
    const sizes = sites.has(name) ? possible : generated;
    const base = extra[1]!;
    sizes.set(base, sizes.has(base) ? 0 : 1 + Number(extra[2]));
  }
  const groups: AtomSite[][] = [];
  for (let i = 0; i < bound.length;) {
    const base = bound[i]!.label;
    const size = generated.get(base) ?? (units.has(base) ? 1 : possible.get(base));
    if (!size || i + size > bound.length) return [];
    if (size > 1) groups.push(bound.slice(i, i + size));
    i += size;
  }
  return groups;
}

/** The groups with one more tied kind on these atoms. */
function withTied(groups: readonly TakenAsOneSite[], labels: readonly string[], kind: string): readonly TakenAsOneSite[] {
  const same = groups.find((g) => g.labels.length === labels.length && labels.every((l) => g.labels.includes(l)));
  if (!same) return [...groups, { labels, kinds: [kind] }];
  return same.kinds.includes(kind) ? groups : groups.map((g) => (g === same ? { ...g, kinds: [...g.kinds, kind] } : g));
}

const KINDS: readonly string[] = ["position", "bIso", "uAniso", "occupancy", "moment", "spin"];

/** The groups the structure carries from an earlier opening; a damaged entry, or one without a known kind, is ignored. */
function markOf(s: StructureModel): readonly TakenAsOneSite[] {
  const raw: unknown = s.takenAsOneSite;
  const strings = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");
  return Array.isArray(raw) ? raw.filter((g: unknown): g is TakenAsOneSite => isRecord(g) && strings(g.labels) && strings(g.kinds) && (g.kinds as string[]).some((k) => KINDS.includes(k))) : [];
}

/** A moment group taken apart: the atoms that keep the shared row, and those that get their own. */
interface MomentSplit {
  readonly from: string;
  readonly to: string;
  readonly apart: readonly (readonly string[])[];
}

/** The structures' sites at one geometry each, by label. */
type Places = readonly ReadonlyMap<string, AtomSite>[];
const anyPlace = (places: Places, a: string, b: string, test: (a: AtomSite, b: AtomSite) => boolean): boolean =>
  places.some((sites) => sites.has(a) && sites.has(b) && test(sites.get(a)!, sites.get(b)!));
const together = (a: AtomSite, b: AtomSite): boolean => almostEqualFractional(a.position, b.position, 1e-3);

/** Each atom, in order, joins the first part where it is together with the first atom, or close to every one. */
function splitOf(group: readonly string[], opened: Places, close: (a: string, b: string) => boolean): MomentSplit {
  const parts: string[][] = [];
  for (const label of group) {
    const part = parts.find((p) => anyPlace(opened, p[0]!, label, together) || p.every((l) => close(l, label)));
    if (part) part.push(label); else parts.push([label]);
  }
  return { from: momentGroupLabel(group), to: momentGroupLabel(parts[0]!), apart: parts.slice(1) };
}

/**
 * The mistaken groups of each structure, with the marks they carry, and the
 * splits of each moment row. `opened` has the sites as the page reads them:
 * two atoms the snap puts on one position are no mistake. Atoms of one moment
 * row that only the snap parts are split without being named. `onPage` gives
 * the structures as the page shows them, the fitted values applied: atoms of a
 * moment row that are within ONE_MOMENT_DISTANCE of each other there stay
 * joined, and a row whose atoms all are is no mistake. `asSaved`: a tie is
 * wrong at the positions in the file, whatever the snap or the distance says.
 */
function mistakenGroups(structures: readonly StructureModel[], opened: readonly StructureModel[], { parameters, bindings }: RefinementState, ws?: Workspace, onPage?: () => readonly StructureModel[]): { readonly groups: (readonly TakenAsOneSite[])[]; readonly moments: ReadonlyMap<string, readonly MomentSplit[]>; readonly asSaved: boolean } {
  // The last occupancy follows the site's total minus the others.
  const userTies = new Set(parameters.filter(isUserTie).map((p) => p.id));
  const sums = new Map<string, string>();
  for (const { follower, leaders } of siteSumConstraints(parameters)) {
    if (userTies.has(follower)) continue;
    for (const id of leaders) sums.set(id, follower);
  }

  const spin = ws?.technique === "pdf" ? ws.spinModel : undefined;
  const magnetic = ws?.technique === "pdf" ? spin?.magnetic : ws?.magnetic;
  const moments = new Map(magnetic?.moments.map((m) => [momentBindingKey(m), m.siteLabel]));
  // Equal magnitudes also share amplitudes, including the quadrature rows.
  const equal = new Map<string, string>();
  for (const p of spin?.parameters ?? parameters) {
    if (p.kind !== "momentMode" || !p.label.includes("=|M|")) continue;
    equal.set(p.id, p.label);
    equal.set(`${p.id}q`, p.label);
  }

  const saved = spin ? [...bindings, ...spin.bindings] : bindings;
  // A nuclear tie was made at the loaded positions. The PDF and powder pages build their moments on the refined structure, the
  // single-crystal page on the loaded one, and the file does not say where the atoms then stood: for a moment both count.
  // Atoms that are together at either are a right tie.
  const places = (s: StructureModel, refined: boolean): Places => {
    const models = [s];
    if (refined) {
      try {
        const base = ws?.technique === "pdf" && ws.positionMode === "irreps" ? ws.distortionModes?.set.parentized ?? s
          : ws?.technique === "singleCrystal" && ws.inverted ? invertedModel(s).structure : s;
        models.push(applyParameters(base, bindings.filter((b) => b.targetId === s.id), Object.fromEntries(withCurrentTies(parameters).map((p) => [p.id, p.value]))).model);
      } catch {
        // A damaged project has no refined structure: judged as loaded.
      }
    }
    return models.map((m) => new Map(m.sites.map((a) => [a.label, a])));
  };
  const closeOnPage = (index: number) => (...labels: [string, string]): boolean => {
    const page = onPage?.()[index];
    const [a, b] = labels.map((l) => page?.sites.find((x) => x.label === l)?.position);
    return page !== undefined && a !== undefined && b !== undefined && withinDistance(page.cell, a, b, ONE_MOMENT_DISTANCE);
  };
  let asSaved = false;
  const moved = new Map<string, MomentSplit[]>();
  const groupsOf = structures.map((s, index) => {
    const hasMoments = magnetic?.structureId === s.id;
    const [before, now] = [places(s, hasMoments), places(opened[index]!, hasMoments)];
    const sites = before[0]!;
    const riding = ws?.technique === "singleCrystal" ? ws.riding ?? s.riding : s.riding;
    const sharedU = new Set(riding?.filter((r) => r.uShared !== undefined).map((r) => r.site));
    const groups = new Map<string, Set<AtomSite>>();
    const kinds = new Map<string, string>();
    for (const b of saved) {
      if (b.targetKey === undefined) continue;
      let label = b.targetKey;
      if (b.kind === "momentMode") {
        if (magnetic?.structureId !== s.id || b.targetId !== magnetic.id) continue;
        label = moments.get(label) ?? label;
      } else {
        if (b.targetId !== s.id) continue;
        if (b.kind === "bIso" || b.kind === "uAniso") {
          if (sharedU.has(label)) continue;
        } else if (b.kind === "positionShift") {
          if (ws?.technique === "pdf" && ws.positionMode === "irreps") continue;
        } else if (b.kind !== "occupancy" && b.kind !== "atomX" && b.kind !== "atomY" && b.kind !== "atomZ") continue;
      }
      const site = sites.get(label);
      if (!site) continue;
      const id = sums.get(b.parameterId) ?? b.parameterId;
      if (!groups.has(id)) groups.set(id, new Set());
      groups.get(id)!.add(site);
      kinds.set(id, b.kind === "momentMode" ? (spin ? "spin" : "moment") : b.kind === "bIso" || b.kind === "uAniso" || b.kind === "occupancy" ? b.kind : "position");
    }
    let found: readonly TakenAsOneSite[] = [];
    for (const [id, bound] of groups) {
      if (bound.size < 2) continue;
      const tie = equal.get(id);
      const members = [...bound];
      for (const group of tie ? tiedMomentGroups(tie, members, sites) : [members]) {
        // The builders compare each site with the first member of its group.
        const labels = group.map((site) => site.label);
        const kind = kinds.get(id)!;
        const moment = kind === "moment" || kind === "spin";
        const [saved, open] = moment ? [before, now] : [before.slice(0, 1), now.slice(0, 1)];
        if (labels.some((l) => anyPlace(before.slice(0, 1), labels[0]!, l, mistakenPair))) asSaved = true;
        const parted = labels.filter((l) => !anyPlace(open, labels[0]!, l, together));
        const wrong = parted.some((l) => !anyPlace(saved, labels[0]!, l, together) && anyPlace(saved, labels[0]!, l, mistakenPair));
        const split = moment && (wrong || parted.some((l) => anyPlace(saved, labels[0]!, l, together))) ? splitOf(labels, open, closeOnPage(index)) : undefined;
        if (split?.apart.length === 0) continue;
        if (wrong) found = withTied(found, labels, kind);
        if (split) moved.set(id, [...(moved.get(id) ?? []), split]);
      }
    }
    return found;
  });
  return { groups: groupsOf, moments: moved, asSaved };
}

/** The groups the warning names, those with an atom in common as one: their atoms still there, at least two. Those that are in one of `but` are left out. */
function namesOf(structures: readonly StructureModel[], groups: readonly (readonly TakenAsOneSite[])[], but: readonly (readonly string[])[] = []): string[][] {
  return structures.flatMap((s, i) => {
    const there = new Set(s.sites.map((a) => a.label));
    let joined: string[][] = [];
    for (const g of groups[i]!) {
      const labels = g.labels.filter((l) => there.has(l)).map((l) => (structures.length > 1 ? `${s.name || s.id}: ${l}` : l));
      if (new Set(labels).size < 2 || but.some((b) => labels.every((l) => b.includes(l)))) continue;
      const touching = joined.filter((j) => j.some((l) => labels.includes(l)));
      const all = [...new Set([...touching.flat(), ...labels])];
      joined = touching.length ? joined.flatMap((j) => (j === touching[0] ? [all] : touching.includes(j) ? [] : [j])) : [...joined, all];
    }
    return joined;
  });
}

/**
 * The workspace with each atom taken apart from a moment group on moment rows
 * of its own, at the value the shared rows give it. Its bindings keep their
 * directions and the model its moments, so nothing calculated changes. A tie
 * to an equal |M| stays with the atoms that keep the row.
 */
export function withOwnMoments(ws: Workspace, splits: ReadonlyMap<string, readonly MomentSplit[]>): Workspace {
  const spin = ws.technique === "pdf" ? ws.spinModel : undefined;
  const magnetic: MagneticModel | undefined = ws.technique === "pdf" ? spin?.magnetic : ws.magnetic;
  if (splits.size === 0 || !magnetic) return ws;
  const moments = new Map(magnetic.moments.map((m) => [momentBindingKey(m), m]));
  const rows = [...ws.refinement.parameters, ...(spin?.parameters ?? [])];
  const bound = [...ws.refinement.bindings, ...(spin?.bindings ?? [])].filter((b) => b.kind === "momentMode" && b.targetId === magnetic.id);
  const siteOf = (b: ParameterBinding): string => moments.get(b.targetKey ?? "")?.siteLabel ?? b.targetKey ?? "";
  const taken = new Set(rows.map((p) => p.id));
  const own: { readonly from: string; readonly id: string; readonly label: string; readonly sites: readonly string[] }[] = [];
  for (const [from, groups] of splits) {
    const label = rows.find((p) => p.id === from)!.label;
    const mode = /_(\d+q?)$/.exec(from)?.[1];
    // " 1 cos" of "Fe1+1 M 1 cos (Mx) =|M| Co1".
    const part = / M((?: \d+)?(?: cos| sin| amp| quad)?) \([^()]*\)/.exec(label)?.[1] ?? "";
    // A quadrature row is named by the direction of its cosine row.
    const amplitude = / (?:sin|quad)$/.test(part) ? from.replace(/q$/, "") : from;
    for (const sites of groups.flatMap((g) => g.apart)) {
      const key = bound.find((b) => b.parameterId === from && siteOf(b) === sites[0])!.targetKey!;
      const basis = (sin: boolean): Vec3 => bound.find((b) => b.parameterId === amplitude && b.targetKey === key && (b.momentPart === "sin") === sin)?.momentBasis ?? [0, 0, 0];
      const orbit = moments.get(key)?.orbitIndex ?? 1;
      let id = mode ? momentRowId(sites[0]!, orbit, mode) : `${from}_${sites[0]!}`;
      while (taken.has(id)) id += "_";
      taken.add(id);
      // The row of a site split into magnetic orbits of equal size drives them all, and names the others as momentModel does.
      const others = [...new Set(bound.filter((b) => b.parameterId === from && b.targetKey !== key && siteOf(b) === sites[0]).map((b) => moments.get(b.targetKey!)?.orbitIndex ?? 1))];
      const tie = others.length && !/ (?:sin|quad)$/.test(part) ? ` =|M| ${others.map((n) => `${momentGroupLabel(sites)} orbit ${n}`).join(", ")}` : "";
      own.push({ from, id, sites, label: `${momentRowLabel(momentGroupLabel(sites), orbit, part, { cos: basis(false), sin: basis(true) })}${tie}` });
    }
  }
  // "Fe1+1" is now "Fe1", also where an equal |M| names it: in a row that follows it, or that it follows.
  // Older files can have literal signs in the list, even when the tie does not parse.
  const refs = (p: RefinementParameter): readonly string[] => {
    const text = p.expression ?? "";
    if (!text.includes('"')) return /hypot\((.*)\)/.exec(text)?.[1]!.split(",") ?? [];
    const tie = savedTie(p);
    return tie?.kind === "norm" ? tie.refIds : [];
  };
  const place = (site: string): number => magnetic.moments.findIndex((m) => m.siteLabel === site);
  const renamed = (p: RefinementParameter): RefinementParameter => {
    const followers = rows.filter((r) => splits.has(r.id) && refs(r).includes(p.id)).map((r) => r.id);
    const changes = new Map([p.id, ...refs(p), ...followers].flatMap((id) => splits.get(id) ?? []).map((c) => [c.from, c.to]));
    const pieces = p.label.split(/( =\|M\| |, |\|M\()/);
    for (const [from, to] of changes) {
      const named = pieces.flatMap((piece, i) => (piece === from || [" M", " orbit ", ")|"].some((next) => piece.startsWith(`${from}${next}`)) ? [i] : []));
      const first = from.replace(/\+\d+$/, "");
      // An atom can bear that very name. The ids of the rows tell whose the first name and |M(…)| are; the equal ones come in the order of the moments.
      const isGroup = (i: number): boolean => {
        const row = i === 0 ? p.id : pieces[i - 1] === "|M(" ? refs(p)[0]! : undefined;
        if (row !== undefined) return row.startsWith(momentRowId(first, 1, ""));
        const same = named.filter((j) => j > 0 && pieces[j] === pieces[i]);
        if (same.length > 1) return (i === same[0]) === (place(first) < place(from));
        return !(pieces[0]!.startsWith(`${pieces[i]!} M`) && isGroup(0));
      };
      const group = place(from) < 0 ? named : named.filter(isGroup);
      for (const i of group) pieces[i] = `${to}${pieces[i]!.slice(from.length)}`;
    }
    const label = pieces.join("");
    return label === p.label ? p : { ...p, label };
  };
  const apart = ({ parameters, bindings }: { readonly parameters: readonly RefinementParameter[]; readonly bindings: readonly ParameterBinding[] }): { parameters: RefinementParameter[]; bindings: ParameterBinding[] } => {
    // A tied row may have been saved behind its tie: the calculation takes what the tie gives, and so does Reset from the start values.
    const now = new Map(withCurrentTies(parameters).map((p) => [p.id, p]));
    const start = new Map(withCurrentTies(parameters.map((p) => ({ ...p, value: p.initialValue }))).map((p) => [p.id, p.value]));
    return {
      parameters: [...parameters.map(renamed), ...own.flatMap(({ from, id, label }) => {
        const row = now.get(from);
        if (!row) return [];
        const { expression: _e, group: _g, esd: _s, ...rest } = row;
        return [{ ...rest, initialValue: start.get(from)!, id, label }];
      })],
      bindings: bindings.map((b) => {
        const row = b.kind === "momentMode" && b.targetId === magnetic.id ? own.find((o) => o.from === b.parameterId && o.sites.includes(siteOf(b))) : undefined;
        return row ? { ...b, parameterId: row.id } : b;
      }),
    };
  };
  const refinement = { ...ws.refinement, ...apart(ws.refinement) };
  return ws.technique === "pdf" ? { ...ws, refinement, spinModel: { ...spin!, ...apart(spin!) } } : { ...ws, refinement };
}

/** Names up to six atoms, group by group, and counts the rest. */
function grouping(groups: readonly (readonly string[])[], found: boolean): string {
  const count = groups.flat().length;
  const list = (names: readonly string[]): string => new Intl.ListFormat("en").format(names);
  const named: (readonly string[])[] = [];
  for (const g of groups) named.push(g.slice(0, 6 - named.flat().length));
  const parts = named.filter((g) => g.length > 0);
  const more = count > 6 ? [`${count - 6} more`] : [];
  const said = [...parts.map(list), ...more];
  const who = parts.length === 1 ? list([...parts[0]!, ...more]) : `${said.slice(0, -1).join(", ")}, and ${said.at(-1)!}`;
  const what = count === 2 ? "treated as one site" : "grouped into shared sites";
  return `${who} were ${what} by mistake ${found ? "when this project was saved" : "in an earlier save of this project"}.`;
}

export interface SharedSitesOpening {
  /** The warning of the wrong ties in the file; else null. */
  readonly note: string | null;
  /** The same with what only the mark still tells, when there is any. */
  readonly reminder?: string;
  /** Wrong ties of the main model are in the file: its fit goes where the rows are rebuilt. */
  readonly found: boolean;
  /** Powder rows stay as saved beside their fit: a tie is wrong, or was as loaded, though the snap or the distance excuses it. */
  readonly keepRows: boolean;
  /** The opened structures with their marks, when those changed. */
  readonly structures?: readonly StructureModel[];
  /** The moment rows that atoms now apart share, by a wrong tie or since the snap, for `withOwnMoments`. */
  readonly moments: ReadonlyMap<string, readonly MomentSplit[]>;
}

/**
 * Atoms on different positions that an older version tied as one site: found
 * from the file's bindings, before the page builds its own rows, or known from
 * the mark the structure keeps until it is loaded again. Only the main model
 * can lose its fit. The local PDF structure is judged where it stands (the page
 * does not snap it); its rows stay tied, and so need no mark. `onPage`: see
 * `mistakenGroups`; it is asked only when a moment row's atoms are apart.
 */
export function sharedSitesOf(structures: readonly StructureModel[], opened: readonly StructureModel[], ws: Workspace, onPage?: () => readonly StructureModel[]): SharedSitesOpening | null {
  const { groups, moments, asSaved } = mistakenGroups(structures, opened, ws.refinement, ws, onPage);
  const found = groups.some((g) => g.length > 0);
  const marks = opened.map((s, i) => groups[i]!.reduce((all, g) => g.kinds.reduce((m, kind) => withTied(m, g.labels, kind), all), markOf(s)));
  const changed = opened.some((s, i) => groups[i]!.length > 0 || (s.takenAsOneSite !== undefined && s.takenAsOneSite?.length !== marks[i]!.length));
  const now = namesOf(opened, groups);
  const earlier = namesOf(opened, marks, now);
  const model = ws.technique === "pdf" ? ws.localStructure : undefined;
  const local = model ? namesOf([model.structure], mistakenGroups([model.structure], [model.structure], model).groups) : [];
  if (!now.length && !earlier.length && !local.length && !changed && moments.size === 0 && !asSaved) return null;
  const boxcar = ws.technique === "pdf" ? ws.boxcar : undefined;
  const cleared = found && ws.technique !== "powder" && (ws.refinement.lastResult || boxcar?.lastRun || boxcar?.joint);
  const text = (before: readonly (readonly string[])[]): string => {
    const main = now.length + before.length > 0;
    const where = local.length ? "In the main structure, " : "";
    const which = local.length ? (main ? "both structures" : "the local structure") : "the structure";
    return [
      ...(now.length ? [where + grouping(now, true)] : []),
      ...(cleared ? ["Its last fit was cleared."] : []),
      ...(before.length ? [where + grouping(before, false)] : []),
      ...(local.length ? [`In the local structure, ${grouping(local, true)}`] : []),
      `Load ${which} again and refit.`,
    ].join(" ");
  };
  return {
    note: now.length || local.length ? text([]) : null,
    ...(earlier.length ? { reminder: text(earlier) } : {}),
    found,
    keepRows: found || asSaved,
    ...(changed ? { structures: opened.map((s, i) => {
      const { takenAsOneSite: _old, ...rest } = s;
      return marks[i]!.length ? { ...rest, takenAsOneSite: marks[i]! } : rest;
    }) } : {}),
    moments,
  };
}
