/**
 * A project with real git for tag waits (docs/task-record.md, "A tag wait"): a bare origin, an
 * upstream clone where work merges and tags are made and pushed, and the project's folder, which
 * never fetches main, so the app's own tag fetch is what brings each merge in.
 */
import { execFileSync } from "node:child_process";
import { type Mock, vi } from "vitest";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import {
  TASK_EVENTS_ID,
  TASK_TAGGED_EVENT,
  withTaskEvents,
} from "../../src/core/orchestrator/taskEvents";
import type { TypedWake } from "../../src/core/orchestrator/wakes";
import type { KindClassifier } from "../../src/core/routing/kindClassifier";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { seedProject } from "../../src/core/workspace/seedProject";
import { fakeCrewmate, setup } from "./crewHarness";
import { freshDatabase } from "./database";
import { scratchDir } from "./scratchDirs";
import { seedDelivery } from "./taskDelivery";

export const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
export const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();

/** Project shop with its origin, an upstream clone that merges and tags, and its folder. */
export function shop(classifier?: KindClassifier) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { realWorkspace: true, ...(classifier ? { classifier } : {}) });
  const origin = scratchDir("infinitary-tag-origin-");
  git(origin, "init", "--bare", "--initial-branch=main");
  const upstream = scratchDir("infinitary-tag-upstream-");
  git(upstream, "clone", "--quiet", origin, ".");
  git(upstream, "commit", "--allow-empty", "-m", "init");
  git(upstream, "push", "--quiet", "origin", "HEAD:main");
  const folder = scratchDir("infinitary-tag-folder-");
  git(folder, "clone", "--quiet", "--no-tags", origin, ".");
  seedProject(h.db, { id: "shop", name: "shop", path: folder, origin, delivery: "direct-pr" });

  /**
   * A merge on origin's main, recorded as the task's merge commit, and the
   * task closed merged; `short` saves its first 11 characters, as a close
   * naming a short commit id once did.
   */
  const merge = (id: string, title: string, parent?: string, short?: "short") => {
    git(upstream, "commit", "--allow-empty", "-m", title);
    git(upstream, "push", "--quiet", "origin", "HEAD:main");
    seedTask(h.tasks, {
      id,
      title,
      status: "queued",
      startPolicy: "on-request",
      repoId: "shop",
      ...(parent ? { parentId: parent } : {}),
    });
    const sha = git(upstream, "rev-parse", "HEAD");
    seedDelivery(h.tasks, id, { mergedSha: short ? sha.slice(0, 11) : sha });
    h.tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  };
  /** A tag at upstream's main as it stands, annotated as a release run makes one, pushed to origin. */
  const tag = (name: string) => {
    git(upstream, "tag", "-a", name, "-m", name);
    git(upstream, "push", "--quiet", "origin", `refs/tags/${name}`);
  };
  const notify: Mock<(wake: TypedWake, origin: "scheduled") => unknown> = vi.fn();
  const scheduler = new Scheduler({
    store: new ScheduleStore(freshDatabase()),
    notify,
    broadcastEvent: () => {},
    now: () => Date.now(),
    events: withTaskEvents(h.tasks, undefined, h.supervisor.inPlaceWork.tagWaits),
  });
  const wait = (filter: Record<string, string>) =>
    scheduler.create(
      { kind: "event", integration: TASK_EVENTS_ID, event: TASK_TAGGED_EVENT, filter },
      "Tell the issue which tag holds the fix.",
      true,
    );
  /** The rule looks now, as on its five-minute tick; the summaries of each run it fired. */
  const look = async () => {
    scheduler.lookNow(TASK_EVENTS_ID);
    await scheduler.settled();
    return notify.mock.calls.map(([wake]) => JSON.stringify(wake));
  };
  return { ...h, crewmate, folder, upstream, merge, tag, scheduler, wait, look, notify };
}
