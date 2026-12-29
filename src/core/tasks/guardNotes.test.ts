import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { PlacedCloses } from "../placed/placedCloses";
import type { WorkDevices } from "../placed/workDevices";
import type { AppDatabase } from "../storage/db";
import type { TaskEvent } from "../storage/taskEventStore";
import { CLOSED_TASK_FILES_KEPT_MS, ClosedTaskFiles } from "./closedTaskFiles";
import { KeptJobs } from "./keptJobs";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { TaskTempFiles } from "./taskTemp";
import { TIMELINE_CAP } from "./timelineCompaction";

/**
 * The captain's ask of Dec 25, 2026, after a held merge card's note was
 * folded and written again without end (#1784): "check other hasNoteWith
 * guards for the same fault". Each case runs a guard's own owner, over a task
 * whose reports alone hold its timeline past the cap, where compaction folds
 * every line it may in the write that adds it. The held card's own case is in
 * crewmateCards.reworkHold.test.ts, a wait for a model's in
 * crewSessions.leftModel.test.ts, and main's unread checks' in
 * mainCheckWake.test.ts.
 */

const TASK = "t-nightly";
const COMPUTER = "mini";
const DAY = 24 * 60 * 60 * 1000;

const opened: AppDatabase[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

/** A task with more reports than the cap, which compaction never folds. */
function longTask(options: { closed?: "done" | "dropped"; there?: boolean } = {}) {
  const db = freshDatabase();
  opened.push(db);
  let clock = 1_798_000_000_000;
  const now = () => (clock += 1);
  const tasks = new TaskService({ db, strict: true, now });
  seedTask(tasks, { id: TASK, title: "Watch the nightly build", status: "idle" });
  for (let pass = 1; pass <= TIMELINE_CAP + 1; pass += 1)
    tasks.turns.recordReport(TASK, { text: `Pass ${pass} of the nightly build is green.` });
  if (options.there) tasks.placement.setDevice(TASK, COMPUTER);
  if (options.closed)
    tasks.close(TASK, {
      status: options.closed,
      reason: options.closed === "done" ? "answered" : "discarded",
      actor: "captain",
    });
  return {
    tasks,
    now,
    later: (ms: number) => {
      clock += ms;
    },
    lines: (written: (event: TaskEvent) => boolean) => tasks.timeline(TASK).filter(written),
    paths: appPathsFor(scratchDir("infinitary-guard-notes-")),
  };
}

const holding = (key: string) => (event: TaskEvent) => event.data?.[key] !== undefined;

describe("a once-only line on a timeline past the compaction cap", () => {
  it.each([
    [
      "tempPending",
      async (): Promise<never> => {
        throw new Error("This task's computer is out of reach.");
      },
    ],
    ["tempRemoved", async () => ({ status: "removed" as const, bytes: 4096 })],
    ["tempKept", async () => ({ status: "kept" as const, bytes: 4096 })],
  ])(
    "says what became of its temporary folder once across restarts: %s",
    async (key, removePlaced) => {
      const { tasks, now, lines, paths } = longTask({ closed: "done", there: true });
      for (let start = 0; start < 3; start += 1) {
        const files = new TaskTempFiles({
          paths,
          tasks,
          now,
          deleteInBackground: () => {},
          removePlaced,
        });
        await files.sweep();
        await files.sweep();
      }
      expect(lines(holding(key))).toHaveLength(1);
    },
  );

  it("says once which files another computer removed and kept, though it answers each start again", async () => {
    const { tasks, now, later, lines, paths } = longTask({ closed: "done", there: true });
    later(CLOSED_TASK_FILES_KEPT_MS + DAY);
    for (let start = 0; start < 3; start += 1) {
      const files = new ClosedTaskFiles({
        paths,
        tasks,
        now,
        deleteInBackground: () => {},
        placed: {
          inReach: () => true,
          keepsThere: () => true,
          remove: async () => ({
            removedFiles: ["sessions"],
            bytes: 10,
            keptFiles: ["evidence"],
            keptBytes: 4096,
          }),
        },
        keep: {
          holdsElsewhere: () => false,
          keptUntil: () => null,
          keepApart: async () => ({ keptFiles: [], bytes: 0, removedFiles: [], removedBytes: 0 }),
          keepThere: (key, closedAt) => ({
            key,
            title: "Nightly build",
            closedAt,
            at: closedAt,
            until: null,
          }),
          keptThere: () => {},
        },
      });
      await files.sweep();
    }
    expect(lines(holding("removedFiles"))).toHaveLength(1);
    expect(lines(holding("keptFiles"))).toHaveLength(1);
  });

  it("says once what its close left on another computer, which then stays listed as unresolved", async () => {
    const { tasks, lines, paths } = longTask({ closed: "done", there: true });
    const report = {
      stops: [{ label: "the preview server", outcome: "failed" }],
      programs: [],
      holders: "checked",
    };
    for (let start = 0; start < 3; start += 1) {
      const closes = new PlacedCloses({
        tasks,
        devices: {
          ask: async () => ({ ok: true, leftovers: report }),
        } as unknown as WorkDevices,
        listsStops: () => true,
        keptJobs: new KeptJobs(join(paths.crewmatesDir, "kept", "jobs.json"), () => 1),
        log: () => {},
      });
      await closes.closeThere(COMPUTER, TASK);
    }
    const written = lines(holding("leftoversComputerId"));
    expect(written).toHaveLength(1);
    expect(tasks.leftoverNotes(COMPUTER).map((event) => event.id)).toEqual([written[0]?.id]);
  });

  it("keeps naming the task Start again filed in its place", () => {
    const { tasks } = longTask({ closed: "dropped" });
    const fresh = tasks.starts.startAgain(TASK, {
      id: "t-nightly-again",
      shape: { kind: "unclear" },
      actor: "captain",
    });
    expect(tasks.graph.startedAgainFrom(fresh)?.id).toBe(TASK);
  });

  it("notes the automation run that started it once, and keeps naming that run", () => {
    const { tasks, lines } = longTask();
    const run = { kind: "automation" as const, ruleId: "nightly-sweep", run: 4 };
    tasks.capture.saveStartedRun(TASK, run);
    tasks.capture.saveStartedRun(TASK, run);
    expect(lines(holding("startedRun"))).toHaveLength(1);
    expect(tasks.capture.startingRun(TASK)).toEqual(run);
  });

  it("attaches a message once, and keeps the answer the message asked for", () => {
    const { tasks, lines } = longTask();
    tasks.capture.openAsk({ id: "m-1", text: "Did the nightly build pass?" });
    expect(tasks.capture.attachAsk("m-1", TASK, "tool:steer_crewmate")).toBe(true);
    expect(tasks.capture.attachAsk("m-1", TASK, "tool:steer_crewmate")).toBe(false);
    tasks.capture.tieRequest("m-1", TASK, "request-1");
    const attached = lines((event) => event.kind === "ask");
    expect(attached).toHaveLength(1);
    expect(attached[0]?.data?.requests).toEqual(["request-1"]);
  });
});
