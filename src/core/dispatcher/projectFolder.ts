import { join } from "node:path";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { RepoPolicyPatch, RepoView } from "@shared/repos";
import type { CoreServices } from "../coreServices";
import { KeyedTurns } from "../keyedTurns";
import { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { type FollowingCopy, followFolder } from "../workspace/folderFollow";
import { pathExists } from "../workspace/worktreeLink";

type FolderServices = Pick<CoreServices, "repos" | "tasks" | "supervisor" | "paths">;

/** Two changes of one project's folder never overlap: each re-reads what the one before it left. */
const changing = new KeyedTurns();

/**
 * Saves a project's changes, and when they name the place its folder moved
 * to, takes its open tasks along (docs/fleet.md, "Following a moved folder"):
 * the working copies here are linked to the folder's new place, then the
 * project's row and its tasks' change in one write (`save`). A folder that
 * lacks a started task's work is refused by that task's name. A copy a closed
 * task still keeps comes along too, so its work can still be saved, and never
 * stands in the way. A refusal, or a
 * save that throws, leaves the links and the record as they were; a stop
 * between the links and the write leaves links that already work, and naming
 * the folder again does both.
 */
export async function saveFollowingFolder(
  services: FolderServices,
  repoId: string,
  changes: RepoPolicyPatch,
  save: () => RepoView,
): Promise<RepoView> {
  const { path } = changes;
  if (path === undefined) return save();
  return changing.run(repoId, async () => {
    const before = services.repos.checkConfigure(repoId, changes);
    // A folder still where it was did not move: a new place is refused while the old one stands.
    if (await pathExists(before.path)) return save();
    const live = services.tasks.listLive().filter((record) => record.repoId === repoId);
    const started: (FollowingCopy & { task: string })[] = [];
    const others: string[] = [];
    const kept = services.tasks
      .withPresentWorkspace()
      .filter((record) => record.repoId === repoId && TaskService.isClosed(record));
    for (const record of [...live, ...kept]) {
      // A task on another computer has its copy there, whatever stands at that path here.
      if (record.deviceId) continue;
      const named = record.worktreeDir;
      // A start cut short leaves a copy at the task's own place that its record does not name yet.
      const cwd = named || join(services.paths.worktreesDir, record.id);
      if (!(await pathExists(cwd))) continue;
      if (named && !TaskService.isClosed(record))
        started.push({ cwd, branch: record.branch, task: `${keyOrId(record)} "${record.title}"` });
      else others.push(cwd);
    }
    const follow = await followFolder(path, started, others);
    if (follow.missing) {
      const missing = new Set(follow.missing);
      const tasks = started.filter((copy) => missing.has(copy.cwd)).map((copy) => copy.task);
      throw new Error(m.projectsFolderLacksWork({ tasks: formatList(tasks) }));
    }
    let saved: RepoView;
    try {
      saved = services.tasks.followFolder(repoId, before.path, save);
    } catch (caught) {
      await follow.undo();
      throw caught;
    }
    services.supervisor.followFolder(
      live.map((record) => record.id),
      before.path,
      saved.path,
    );
    return saved;
  });
}
