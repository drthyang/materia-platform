/**
 * A history step as the page shows it once it is opened.
 *
 * Opening a step is opening a project, and that can correct what an earlier
 * version saved: a tied row that stood at its own number is brought to its
 * tie's value, a site to its special position, a mode row to today's basis.
 * The page then differs from the step as recorded with nothing edited. Asked
 * "has the user changed anything since this step?", the shell compares with the
 * step as it opens too (`isCurrentStep`): otherwise Back took the correction for
 * an edit, recorded it as a step nobody made, and came back to where it was.
 */
import type { StructureModel } from "@/core/crystal/types";
import { snapshotKey, stepById, type HistoryStep, type ProjectHistory, type Snapshot } from "@/core/project/history";
import { restoreHistoryStep } from "@/core/project/io";
import type { Workspace } from "@/core/project/types";
import { reopenedWorkspace } from "@/app/pdfModeBasis";
import { pdfPage, workspaceOf as pdfWorkspaceOf } from "@/app/pdfPage";
import { modulatedInputsFrom, NEW_MODULATED, powderWorkspaceFrom, sessionFromPowderWorkspace } from "@/app/projectIo";
import { kTextOnFile } from "@/app/intExport";
import { singleCrystalPage, workspaceOf as singleCrystalWorkspaceOf } from "@/app/singleCrystalPage";
import { leftNearSpecial, snapProjectStructures } from "@/app/snapOnOpen";

/** What a step puts on the page, read as a project file is, the note its reading gives and its atoms left near a special position. Throws for a step that cannot be opened. */
export function openStep(history: ProjectHistory, id: string): { readonly snapshot: Snapshot; readonly note: string | null; readonly left: ReturnType<typeof leftNearSpecial>; readonly keepPowderRows?: boolean } {
  const step = restoreHistoryStep(history, id);
  // A step's structures are read as a project's are; the open said which sites moved.
  const { structures } = snapProjectStructures(step.structures, step.workspace);
  const { workspace, ...opening } = reopenedWorkspace(structures, step.workspace, step.structures);
  return { snapshot: { structures, workspace }, left: leftNearSpecial(step.structures, structures, step.workspace), ...opening };
}

/** The workspace the page writes when `ws` was just opened on it and nothing was changed. */
export function untouched(structures: readonly StructureModel[], ws: Workspace, keepPowderRows?: boolean): Workspace {
  switch (ws.technique) {
    case "powder": {
      const r = sessionFromPowderWorkspace(ws, structures, keepPowderRows);
      return powderWorkspaceFrom(r.session, r.result, r.instrument, r.instrumentLoaded, r.view);
    }
    case "singleCrystal": {
      // The panel as the page opens it: the step's inputs, or a new panel's; and the magnetic file's k filled into a blank k
      // (kTextOnFile), which the page does itself and which is no change.
      const modulated = ws.modulated ? modulatedInputsFrom(ws.modulated) : NEW_MODULATED;
      const kText = kTextOnFile(modulated.kText, null, ws.magneticDataset?.propagation).text;
      return singleCrystalWorkspaceOf(singleCrystalPage(structures[0]!, ws.dataset, { restore: ws }), {
        magneticDataset: ws.magneticDataset ?? null,
        modulated: { ...modulated, kText },
      });
    }
    case "pdf":
      return pdfWorkspaceOf(pdfPage(structures[0]!, ws.pattern, { extraPhases: structures.slice(1), restore: ws }));
  }
}

/** Each step's key as it opens: a step never changes, so it is worked out once. */
const OPENED = new WeakMap<HistoryStep, string | null>();

function openedKey(history: ProjectHistory): string | null {
  const step = stepById(history, history.current);
  if (!step) return null;
  const known = OPENED.get(step);
  if (known !== undefined) return known;
  let key: string | null = null;
  try {
    const { snapshot: { structures, workspace }, keepPowderRows } = openStep(history, step.id);
    key = snapshotKey({ structures, workspace: untouched(structures, workspace, keepPowderRows) });
  } catch {
    // A step that cannot be opened is not what the page shows.
  }
  OPENED.set(step, key);
  return key;
}

/** Whether the page still shows the current step as opening it gives it: there is no change of the user's to record. */
export const isCurrentStep = (history: ProjectHistory, live: Snapshot): boolean => openedKey(history) === snapshotKey(live);
