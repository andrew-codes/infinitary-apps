import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DOCS, drawn, END, problems, START } from "../scripts/move-crossing.ts";

// Intent: the crossing map's plan (part 1 of the plan for robust task moves): "a build-time
// check fails when a per-task store on a computer has no row, as scripts/second-copies.ts
// does", and docs/helper.md, "Moving a started task", draws its table from the map.

const REPO_ROOT = resolve(__dirname, "..");

let scratch: string | undefined;

/** The check reads src/core's sources, placedTaskFolders and the docs page; the scratch root copies just those. */
function copyOfTheProject(): string {
  scratch = mkdtempSync(join(tmpdir(), "move-crossing-"));
  const root = scratch;
  cpSync(join(REPO_ROOT, "src/core"), join(root, "src/core"), {
    recursive: true,
    filter: (from) =>
      statSync(from).isDirectory() || (from.endsWith(".ts") && !from.endsWith(".test.ts")),
  });
  for (const path of ["src/shared/work.ts", DOCS]) cpSync(join(REPO_ROOT, path), join(root, path));
  return root;
}

afterEach(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

function append(root: string, path: string, text: string): void {
  writeFileSync(join(root, path), `${readFileSync(join(root, path), "utf8")}\n${text}\n`);
}

describe("the crossing map's build check", () => {
  it("passes on this checkout", () => {
    expect(problems(REPO_ROOT)).toEqual([]);
  });

  it("fails on a new file in a task's folder on a computer that runs work that no row names", () => {
    const root = copyOfTheProject();
    expect(problems(root)).toEqual([]);
    append(
      root,
      "src/core/helper/placedTasks.ts",
      'export const draftsOf = (tasks: PlacedTasks, task: string) => join(tasks.folders(task).root, "drafts.json");',
    );

    const found = problems(root);

    expect(found).toHaveLength(1);
    expect(found[0]).toContain('"drafts.json"');
    expect(found[0]).toContain("src/core/helper/placedTasks.ts");
  });

  it("fails on a new folder of a computer that holds per-task entries", () => {
    const root = copyOfTheProject();
    const cleanUp = join(root, "src/core/helper/cleanUp.ts");
    writeFileSync(
      cleanUp,
      readFileSync(cleanUp, "utf8").replace("const ALWAYS = [", 'const ALWAYS = [\n  "drafts",'),
    );

    const found = problems(root);

    expect(found).toHaveLength(1);
    expect(found[0]).toContain('computer folder "drafts"');
  });

  it("fails on a new file the first mate's computer keeps in a task's folder", () => {
    const root = copyOfTheProject();
    append(
      root,
      "src/core/paths.ts",
      'export const crewmateDraftsDir = (paths: AppPaths, taskId: string) => join(paths.crewmatesDir, taskId, "drafts");',
    );

    expect(problems(root)).toEqual([expect.stringContaining('task folder name "drafts"')]);
  });

  it("fails when a place it reads store names from is renamed, rather than passing on fewer stores", () => {
    const root = copyOfTheProject();
    const work = join(root, "src/shared/work.ts");
    writeFileSync(
      work,
      readFileSync(work, "utf8").replace(
        "export function placedTaskFolders",
        "export function taskFoldersThere",
      ),
    );

    expect(problems(root)).toEqual([
      expect.stringContaining(
        "src/shared/work.ts placedTaskFolders: the crossing check found no per-task store names here",
      ),
    ]);
  });

  it("fails when the docs table differs from the map, and --write's drawing makes it pass", () => {
    const root = copyOfTheProject();
    const docs = join(root, DOCS);
    const text = readFileSync(docs, "utf8");
    const start = text.indexOf(START);
    const end = text.indexOf(END);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const stale = text.replace("| Conversation |", "| The conversation |");
    expect(stale).not.toBe(text);
    writeFileSync(docs, stale);

    expect(problems(root)).toEqual([expect.stringContaining("the crossing table differs")]);

    writeFileSync(docs, drawn(stale) ?? "");
    expect(problems(root)).toEqual([]);
    expect(readFileSync(docs, "utf8")).toBe(text);
  });

  it("fails when the docs lose the table's marks", () => {
    const root = copyOfTheProject();
    const docs = join(root, DOCS);
    writeFileSync(docs, readFileSync(docs, "utf8").replace(START, ""));

    expect(problems(root)).toEqual([expect.stringContaining("are missing")]);
  });
});
