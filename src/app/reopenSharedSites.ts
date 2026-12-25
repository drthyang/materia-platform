import type { AtomSite, StructureModel } from "@/core/crystal/types";
import { almostEqualFractional } from "@/core/crystal/symmetry";
import { momentBindingKey } from "@/core/magnetic/types";
import type { Workspace } from "@/core/project/types";
import { isUserTie } from "@/core/refinement/constraints";
import { siteSumConstraints } from "@/core/workflow/structureRefinement";

/** The old test accepted every gap over one cell, even a cell and a quarter. */
function mistakenPair(a: AtomSite, b: AtomSite): boolean {
  return a.position.every((x, i) => {
    const d = Math.abs(x - b.position[i]!);
    return Math.min(d, 1 - d) <= 1e-3;
  }) && !almostEqualFractional(a.position, b.position, 1e-3);
}

/** Read the file's bindings before the page builds its own rows. */
export function sharedSiteNote(structures: readonly StructureModel[], ws: Workspace): string | null {
  const { parameters, bindings } = ws.refinement;
  // The last occupancy follows the site's total minus the others.
  const userTies = new Set(parameters.filter(isUserTie).map((p) => p.id));
  const sums = new Map<string, string>();
  for (const { follower, leaders } of siteSumConstraints(parameters)) {
    if (userTies.has(follower)) continue;
    for (const id of leaders) sums.set(id, follower);
  }

  const spin = ws.technique === "pdf" ? ws.spinModel : undefined;
  const magnetic = ws.technique === "pdf" ? spin?.magnetic : ws.magnetic;
  const moments = new Map(magnetic?.moments.map((m) => [momentBindingKey(m), m.siteLabel]));
  // Equal magnitudes also share amplitudes, including the quadrature rows.
  const equal = new Set((spin?.parameters ?? parameters)
    .filter((p) => p.kind === "momentMode" && p.label.includes("=|M|"))
    .flatMap((p) => [p.id, `${p.id}q`]));

  const saved = spin ? [...bindings, ...spin.bindings] : bindings;
  const names: string[] = [];
  for (const s of structures) {
    const sites = new Map(s.sites.map((a) => [a.label, a]));
    const riding = ws.technique === "singleCrystal" ? ws.riding ?? s.riding : s.riding;
    const sharedU = new Set(riding?.filter((r) => r.uShared !== undefined).map((r) => r.site));
    const first = new Map<string, AtomSite>();
    const affected = new Set<string>();
    for (const b of saved) {
      if (b.targetKey === undefined) continue;
      let label = b.targetKey;
      if (b.kind === "momentMode") {
        if (magnetic?.structureId !== s.id || b.targetId !== magnetic.id || equal.has(b.parameterId)) continue;
        label = moments.get(label) ?? label;
      } else {
        if (b.targetId !== s.id) continue;
        if (b.kind === "bIso" || b.kind === "uAniso") {
          if (sharedU.has(label)) continue;
        } else if (b.kind === "positionShift") {
          if (ws.technique === "pdf" && ws.positionMode === "irreps") continue;
        } else if (b.kind !== "occupancy" && b.kind !== "atomX" && b.kind !== "atomY" && b.kind !== "atomZ") continue;
      }
      const site = sites.get(label);
      if (!site) continue;
      const id = sums.get(b.parameterId) ?? b.parameterId;
      // The builders compare each site with the first member of its group.
      const rep = first.get(id);
      if (!rep) first.set(id, site);
      else if (mistakenPair(rep, site)) {
        affected.add(rep.label);
        affected.add(label);
      }
    }
    for (const label of affected) names.push(structures.length > 1 ? `${s.name || s.id}: ${label}` : label);
  }
  if (!names.length) return null;
  const who = names.length > 6 ? `${names.slice(0, 6).join(", ")}, and ${names.length - 6} more` : new Intl.ListFormat("en").format(names);
  const what = names.length === 2 ? "treated as one site" : "grouped into shared sites";
  const cleared = ws.technique !== "powder" && ws.refinement.lastResult ? " Its last fit was cleared." : "";
  return `${who} were ${what} by mistake when this project was saved.${cleared} Load the structure again and refit.`;
}
