/**
 * A saved project's structures as they are opened. A site within 1e-3 of its
 * special position is placed on it exactly, as a structure file's is on load
 * (specialPositions.ts), so a project saved from a rounded CIF before the snap
 * opens on the same geometry as that CIF loaded now. The project stores the
 * structure as JSON and every positional parameter as a shift from the stored
 * position along the site's allowed directions, so a saved fit keeps its
 * meaning on the snapped anchor.
 *
 * A site written with three decimals (0.333, 0.667) that only a file's load
 * would place stays as saved, and the page names it. Its occupancy, U, shifts,
 * mode rows and moments were made for the position as saved: a third of an atom
 * counted three times (from a SHELX file), a row x − y the special position does
 * not have. A project says neither how its coordinates were written nor where
 * its occupancy came from.
 *
 * One exception: the primary phase of a PDF workspace with a distortion-mode
 * set in force. The set stores its own anchor (the parentized child, saved in
 * full because it cannot be rebuilt from the structure), so that structure is
 * read as saved; the snap would move it off the set's anchor.
 */
import type { StructureModel } from "@/core/crystal/types";
import type { Workspace } from "@/core/project/types";
import { keptPositions, nearSpecialPositions, snapToSpecialPositions, storedPositionOf, type KeptPosition, type NearSpecial, type SiteSnap } from "@/core/crystal/specialPositions";

/** The structures with their sites on their exact special positions, and the sites moved (all phases, in order). */
export function snapProjectStructures(structures: readonly StructureModel[], workspace: Workspace): { readonly structures: readonly StructureModel[]; readonly snapped: readonly SiteSnap[] } {
  const snapped: SiteSnap[] = [];
  const out = structures.map((s, i) => {
    if (i === 0 && workspace.technique === "pdf" && workspace.distortionModes) return s;
    const r = snapToSpecialPositions(s, storedPositionOf);
    snapped.push(...r.snapped);
    return r.structure;
  });
  return snapped.length === 0 ? { structures, snapped } : { structures: out, snapped };
}

/**
 * The atoms left near a special position in a project whose `saved` structures
 * opened as `opened`: those that stay as saved though a structure file's load
 * would place them (a PDF's local structure's among them), and the others.
 */
export function leftNearSpecial(saved: readonly StructureModel[], opened: readonly StructureModel[], workspace: Workspace): { readonly kept: readonly KeptPosition[]; readonly near: readonly NearSpecial[] } {
  const kept = saved.map(keptPositions);
  const local = workspace.technique === "pdf" && workspace.localStructure ? keptPositions(workspace.localStructure.structure) : [];
  return {
    kept: [...kept.flat(), ...local.map((k) => ({ ...k, label: `${k.label} (local structure)` }))],
    near: opened.flatMap((s, i) => nearSpecialPositions({ ...s, sites: s.sites.filter((_, j) => !kept[i]!.some((k) => k.index === j)) })),
  };
}
