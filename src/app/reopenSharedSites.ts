import type { AtomSite, StructureModel } from "@/core/crystal/types";
import { almostEqualFractional } from "@/core/crystal/symmetry";
import { momentBindingKey } from "@/core/magnetic/types";
import type { RefinementState, Workspace } from "@/core/project/types";
import { isUserTie } from "@/core/refinement/constraints";
import { siteSumConstraints } from "@/core/workflow/structureRefinement";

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

/** The local PDF structure has its own atomic rows, independent of the main model and its modes. */
function affectedSites(structures: readonly StructureModel[], { parameters, bindings }: RefinementState, ws?: Workspace): string[] {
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
  const names: string[] = [];
  for (const s of structures) {
    const sites = new Map(s.sites.map((a) => [a.label, a]));
    const riding = ws?.technique === "singleCrystal" ? ws.riding ?? s.riding : s.riding;
    const sharedU = new Set(riding?.filter((r) => r.uShared !== undefined).map((r) => r.site));
    const groups = new Map<string, Set<AtomSite>>();
    const affected = new Set<string>();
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
    }
    for (const [id, bound] of groups) {
      if (bound.size < 2) continue;
      const tie = equal.get(id);
      const members = [...bound];
      for (const group of tie ? tiedMomentGroups(tie, members, sites) : [members]) {
        // The builders compare each site with the first member of its group.
        if (group.some((site) => mistakenPair(group[0]!, site))) {
          for (const member of group) affected.add(member.label);
        }
      }
    }
    for (const label of affected) names.push(structures.length > 1 ? `${s.name || s.id}: ${label}` : label);
  }
  return names;
}

function grouping(names: string[]): string {
  const who = names.length > 6 ? `${names.slice(0, 6).join(", ")}, and ${names.length - 6} more` : new Intl.ListFormat("en").format(names);
  const what = names.length === 2 ? "treated as one site" : "grouped into shared sites";
  return `${who} were ${what} by mistake when this project was saved.`;
}

/** Read the file's bindings before the page builds its own rows. Only the main model can lose its fit. */
export function sharedSiteNote(structures: readonly StructureModel[], ws: Workspace): { note: string; main: boolean } | null {
  const main = affectedSites(structures, ws.refinement, ws);
  const model = ws.technique === "pdf" ? ws.localStructure : undefined;
  const local = model ? affectedSites([model.structure], model) : [];
  if (!main.length && !local.length) return null;
  const boxcar = ws.technique === "pdf" ? ws.boxcar : undefined;
  const cleared = ws.technique !== "powder" && (ws.refinement.lastResult || boxcar?.lastRun || boxcar?.joint);
  const parts: string[] = [];
  if (main.length) {
    parts.push((local.length ? "In the main structure, " : "") + grouping(main));
    if (cleared) parts.push("Its last fit was cleared.");
  }
  if (local.length) parts.push(`In the local structure, ${grouping(local)}`);
  const which = local.length ? (main.length ? "both structures" : "the local structure") : "the structure";
  parts.push(`Load ${which} again and refit.`);
  return { note: parts.join(" "), main: main.length > 0 };
}
