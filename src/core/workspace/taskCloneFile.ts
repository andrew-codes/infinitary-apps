import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

/**
 * A task's own clone (docs/worker-environments.md, "In the app"), as the app
 * notes it beside the folder and never in it: a container has the folder's
 * git settings to write, so what they say names no repository here.
 */
const taskCloneSchema = z.object({ taskId: z.string(), repoDir: z.string(), branch: z.string() });

export type TaskClone = z.infer<typeof taskCloneSchema>;

export function taskCloneFile(cwd: string): string {
  return `${resolve(cwd)}.clone.json`;
}

/**
 * The clone noted for the folder `cwd`; null for every other folder. An
 * unreadable note throws. Read on this thread: `git()` asks before each
 * command it starts, and a wait there would reorder every caller's steps
 * for a file most folders do not have.
 */
export function taskCloneAt(cwd: string): TaskClone | null {
  if (!cwd) return null;
  let text: string;
  try {
    text = readFileSync(taskCloneFile(cwd), "utf8");
  } catch (caught) {
    const code = (caught as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw caught;
  }
  return taskCloneSchema.parse(JSON.parse(text));
}
