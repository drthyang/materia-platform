/**
 * The Can lines view in the project file (a new, optional `canLines` field of a
 * powder workspace): what an old project and a newer one do on opening. The
 * files in fixtures/canLines are real: `powder-main` was saved by `main`
 * (d6bf1d56, before this field); `powder-can-lines` by this branch with the can
 * lines on and two d-scales; `newer-resaved-by-main` is that newer file opened
 * by `main` and saved again there.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseProject, serializeProject } from "@/core/project/io";
import { DEFAULT_INSTRUMENT } from "@/app/powderSession";
import { powderWorkspaceFrom, projectFileFor, sessionFromPowderWorkspace } from "@/app/projectIo";
import { canLinesFromSaved } from "@/app/ui/CanLines";

const read = (name: string): string => readFileSync(`src/app/fixtures/canLines/${name}.materia.json`, "utf8");
const open = (text: string) => {
  const f = parseProject(text);
  if (f.workspace.technique !== "powder") throw new Error("technique");
  return { f, back: sessionFromPowderWorkspace(f.workspace, f.structures) };
};
const resave = (text: string): string => {
  const { f, back } = open(text);
  return serializeProject(projectFileFor({ structures: f.structures, workspace: powderWorkspaceFrom(back.session, null, DEFAULT_INSTRUMENT, false, back.view), title: f.metadata.title, createdAt: "2026-12-22T00:00:00.000Z" }));
};

describe("the Can lines field: old and newer projects on opening", () => {
  it("an old project (saved by main) opens with the can lines off and every d-scale 1, and saves back without the field, byte for byte but for the time of the save", () => {
    const old = read("powder-main");
    const { back } = open(old);
    expect(back.view.canLines).toBeUndefined();
    expect(canLinesFromSaved(back.view.canLines)).toEqual({ on: false, scales: {} });
    // Byte for byte but for the time of the save, which every save writes.
    const timeless = (text: string): string => text.replace(/"modifiedAt": "[^"]*"/, '"modifiedAt": "…"');
    expect(timeless(resave(old))).toBe(timeless(old));
  });

  it("a newer project opens with its can lines on and its d-scales", () => {
    const { f, back } = open(read("powder-can-lines"));
    expect(f.workspace.technique === "powder" && f.workspace.canLines).toEqual({ on: true, scales: { V: 0.99864, Al: 0.99629 } });
    expect(canLinesFromSaved(back.view.canLines)).toEqual({ on: true, scales: { V: 0.99864, Al: 0.99629 } });
  });

  it("main opens the newer project (it ignores the field) and drops it on saving: opened here again, the can lines are off", () => {
    const resaved = read("newer-resaved-by-main");
    expect(resaved).not.toContain("canLines");
    expect(canLinesFromSaved(open(resaved).back.view.canLines)).toEqual({ on: false, scales: {} });
  });
});
