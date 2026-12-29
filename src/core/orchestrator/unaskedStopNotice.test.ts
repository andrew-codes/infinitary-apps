import type { FmEvent } from "@shared/events";
import type { UnaskedStop } from "@shared/unaskedStop";
import { describe, expect, it } from "vitest";
import type { JobExit } from "../jobs/jobManager";
import { openInMemoryDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { JobStore } from "../storage/jobStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { UnaskedStopNotice } from "./unaskedStopNotice";
import { renderWake } from "./wakes";

/**
 * What the start after a stop signal nobody asked for says (docs/run.md, "A
 * stop nobody asked for"), from the spec: "The next start tells the first
 * mate once: when it came, how many this hour, the jobs and turns it cut" and
 * "A crewmate whose job it cut is told to check that command before running
 * it again". The record is a real one in memory.
 */

const STOP: UnaskedStop = { signal: "SIGTERM", at: 5_000, stoppedAt: 5_400, count: 2, held: false };

function lastRun() {
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db, { now: () => 6_000 });
  const tasks = new TaskService({ db });
  seedTask(tasks, { id: "cut", title: "Serve the preview", status: "running" });
  seedTask(tasks, { id: "idle", title: "Write the notes", status: "running" });
  seedTask(tasks, {
    id: "away",
    title: "Build it over there",
    deviceId: "mini",
    status: "running",
  });
  const jobs = new JobStore(db);
  const start = (stop = STOP, booted = 1_000) =>
    new UnaskedStopNotice(stop, { inbox, tasks, jobs: jobs.rows(), booted });
  const told: string[] = [];
  const events: FmEvent[] = [];
  const tell = (notice: UnaskedStopNotice) =>
    notice.tell({
      wake: (wake) => {
        const id = inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "agent");
        if (id !== null) told.push(renderWake(wake));
        return id;
      },
      broadcastEvent: (event) => void events.push(event),
    });
  return { inbox, jobs, start, told, events, tell };
}

describe("the start after a stop signal nobody asked for", () => {
  it("tells the first mate once which turns and jobs it cut, however many starts read the record", () => {
    const { inbox, jobs, start, told, events, tell } = lastRun();
    // The crewmate's turn held its guidance as the signal came; the other's still waits in line.
    const row = inbox.enqueue("cut", "Serve the preview on port 3000.");
    inbox.markDelivered([row]);
    inbox.enqueue("idle", "Write the notes.");
    // A turn on another computer went on without this one.
    inbox.markDelivered([inbox.enqueue("away", "Build it on the other computer.")]);
    // This stop killed the first; an earlier stop killed the second.
    jobs.keep({ id: "job-1", ownerId: "cut", command: "pnpm dev", startedAt: 100 });
    jobs.markStopped("job-1", "cut", 5_100);
    jobs.keep({ id: "job-2", ownerId: "idle", command: "pnpm docs", startedAt: 100 });
    jobs.markStopped("job-2", "idle", 4_000);

    const first = start();
    tell(first);
    tell(start());

    expect(told).toHaveLength(1);
    expect(told[0]).toContain("at 1970-01-01T00:00:05.000Z");
    expect(told[0]).toContain("It was number 2 within an hour");
    expect(told[0]).toMatch(/It cut these turns[^:]*: \S+ "Serve the preview"\./);
    expect(told[0]).toMatch(
      /It cut these background jobs: "pnpm dev" \(\S+ "Serve the preview"\)\./,
    );
    expect(events).toEqual([{ type: "stop_unasked", held: false }]);
  });

  it("after the computer started again, says neither that the run stayed stopped nor that it came back by itself, and nothing in Activity", () => {
    const { start, told, events, tell } = lastRun();
    // The computer's own shutdown was the third unasked stop within the hour.
    tell(start({ ...STOP, count: 3, held: true }, 9_000));
    expect(told[0]).toContain(
      "It was number 3 within an hour. This computer has started again since",
    );
    expect(events).toEqual([]);
  });

  it("marks only the ends of the jobs it cut", () => {
    const { jobs, start } = lastRun();
    jobs.keep({ id: "job-1", ownerId: "cut", command: "pnpm dev", startedAt: 100 });
    jobs.markStopped("job-1", "cut", 5_100);
    const notice = start();
    const end = (jobId: string): JobExit => ({
      jobId,
      ownerId: "cut",
      command: "pnpm dev",
      exitCode: null,
      durationMs: 5_000,
      tail: "",
      interrupted: "quit",
    });
    expect(notice.end(end("job-1"))).toEqual({ ...end("job-1"), unasked: true });
    expect(notice.end(end("job-2"))).toEqual(end("job-2"));
  });
});
