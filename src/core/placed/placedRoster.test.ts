import { join } from "node:path";
import type { PlacedRosterTask } from "@shared/work";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmatePlacedDir } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { PlacedLedger } from "./placedLedger";
import { PlacedSessions } from "./placedSessions";
import { WorkDevices } from "./workDevices";

/**
 * A work computer's contact reads its roster against the record with
 * narrow reads (INF-3040): one composed task per roster entry and then
 * every task held the main thread a third of a second on a long record.
 * The narrow reads must still decide what the composed ones did.
 */

const THERE = "work-computer";

function contactWith(
  tasks: TaskService,
  listed: (Pick<PlacedRosterTask, "task" | "closed"> & Partial<PlacedRosterTask>)[],
  paths = appPathsFor("/nowhere/infinitary-placed-roster"),
) {
  const devices = new WorkDevices();
  let contact: (heard: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
  const asked: string[] = [];
  devices.attach({
    ask: async (_deviceId, channel, args) => {
      const task = (args as [{ task?: string }?])[0]?.task;
      asked.push(task ? `${channel} ${task}` : channel);
      if (channel !== "inf:session:roster") return new Promise(() => {});
      return {
        tasksDir: join(paths.userData, "there", "tasks"),
        worktreesDir: join(paths.userData, "there", "worktrees"),
        tasks: listed.map((row) => ({ open: false, seq: 0, ...row })),
      };
    },
    onWorkDevice: (listener) => {
      contact = listener;
      return () => {};
    },
    onViewDevice: () => () => {},
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks,
    paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: () => undefined,
    broadcastEvent: () => {},
    now: () => Date.now(),
    log: () => {},
  });
  return {
    asked,
    placed,
    reach: async () => {
      contact({ deviceId: THERE, contact: "in-reach" });
      for (let turn = 0; turn < 10; turn += 1)
        await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function closedWithCopy(tasks: TaskService, id: string, deviceId: string) {
  seedTask(tasks, { id, title: id, status: "idle", deviceId, worktreeDir: `/there/${id}` });
  tasks.close(id, { status: "done", reason: "merged", actor: "host" });
}

describe("a work computer's contact", () => {
  it("releases its live tasks oldest first even when the roster omits them", async () => {
    const tasks = new TaskService({ db: freshDatabase(), now: () => Date.now() });
    seedTask(tasks, { id: "a", title: "later", status: "idle", deviceId: THERE, createdAt: 2 });
    seedTask(tasks, { id: "b", title: "first", status: "queued", deviceId: THERE, createdAt: 1 });
    seedTask(tasks, { id: "c", title: "elsewhere", status: "idle", deviceId: "other" });
    seedTask(tasks, { id: "d", title: "home", status: "idle" });
    closedWithCopy(tasks, "closed", THERE);
    const roster = contactWith(tasks, []);
    const releases: string[][] = [];
    roster.placed.serve({
      adopt: async () => {
        throw new Error("An empty roster has no session to adopt.");
      },
      caughtUp: (ids) => releases.push([...ids]),
      settled: () => {},
      jobExit: () => {},
      reopened: () => {},
    });
    await roster.reach();
    expect(releases).toEqual([["b", "a"]]);
  });

  it("counts a closed task's working copy gone once that computer no longer lists it, and only then", async () => {
    const tasks = new TaskService({ db: freshDatabase(), now: () => Date.now() });
    closedWithCopy(tasks, "t-unlisted", THERE);
    closedWithCopy(tasks, "t-listed", THERE);
    closedWithCopy(tasks, "t-elsewhere", "another-computer");
    seedTask(tasks, {
      id: "t-open",
      title: "open",
      status: "idle",
      deviceId: THERE,
      worktreeDir: "/there/t-open",
    });
    for (const id of ["t-unlisted", "t-listed", "t-elsewhere", "t-open"])
      expect(tasks.get(id)?.workspaceState, id).toBe("present");

    await contactWith(tasks, [{ task: "t-listed", closed: true }]).reach();

    expect(tasks.get("t-unlisted")?.workspaceState).toBe("removed");
    expect(tasks.get("t-listed")?.workspaceState).toBe("present");
    expect(tasks.get("t-elsewhere")?.workspaceState).toBe("present");
    expect(tasks.get("t-open")?.workspaceState).toBe("present");
  });

  it("closes there both a listed task this Mac records on another computer, by the leftover rule, and one closed here", async () => {
    const tasks = new TaskService({ db: freshDatabase(), now: () => Date.now() });
    closedWithCopy(tasks, "t-elsewhere", "another-computer");
    seedTask(tasks, { id: "t-closing", title: "closing", status: "idle", deviceId: THERE });
    tasks.close("t-closing", { status: "done", reason: "merged", actor: "host" });
    const roster = contactWith(tasks, [
      { task: "t-elsewhere", closed: true },
      { task: "t-closing", closed: false },
    ]);
    await roster.reach();
    expect(roster.asked.toSorted()).toEqual([
      "inf:session:close t-closing",
      "inf:session:close t-elsewhere",
      "inf:session:roster",
    ]);
  });

  // INF-18772: a computer may still hold an ended stay's events (`stay-numbers.md`), whose
  // numbers say nothing of the new stay's: a place moved past them would drop its events unheard.
  it("moves a place past the events that computer let go of, and never past an ended stay's", async () => {
    const tasks = new TaskService({ db: freshDatabase(), now: () => Date.now() });
    const paths = appPathsFor(scratchDir("infinitary-placed-roster-"));
    for (const id of ["t-lost", "t-back"]) {
      seedTask(tasks, { id, title: id, status: "idle", deviceId: THERE });
      // There, home and there again: its third stay.
      for (const on of [THERE, null, THERE]) tasks.starts.beginStay(id, on);
    }
    const { reach } = contactWith(
      tasks,
      [
        { task: "t-back", closed: false, seq: 98_371, kept: 98_371, stay: 1 },
        { task: "t-lost", closed: false, seq: 40, kept: 40, stay: 3 },
      ],
      paths,
    );
    await reach();
    const place = (id: string) => new PlacedLedger(crewmatePlacedDir(paths, id)).place().kept;
    await expect.poll(() => place("t-lost")).toBe(40);
    expect(place("t-back")).toBe(0);
  });

  // The claude-midtask answer "stay": after this Mac or that computer
  // restarted, no conversation is open there, and the roster still names the
  // account the task's conversation ran on, which its reopen keeps.
  it("names the computer's own account a task last ran on there while no conversation is open", async () => {
    const tasks = new TaskService({ db: freshDatabase(), now: () => Date.now() });
    seedTask(tasks, { id: "t-ran", title: "ran", status: "idle", deviceId: THERE });
    seedTask(tasks, { id: "t-unbound", title: "unbound", status: "idle", deviceId: THERE });
    const roster = contactWith(tasks, [
      { task: "t-ran", closed: false, accountId: "acct_e4845125" },
      { task: "t-unbound", closed: false },
    ]);
    await roster.reach();
    expect(roster.placed.accountOf(THERE, "t-ran")).toBe(`acct_e4845125@${THERE}`);
    expect(roster.placed.accountOf(THERE, "t-unbound")).toBeUndefined();
  });
});
