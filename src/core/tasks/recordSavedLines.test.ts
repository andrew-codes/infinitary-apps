import { inLanguage } from "@shared/i18n/current";
import { englishOf, said } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import { QUEUED_ACTIVITY, UNQUEUED_ACTIVITY } from "@shared/taskQueue";
import type { TaskActivityLine, TaskDetail } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { TaskTimeline } from "./taskTimeline";
import { TIMELINE_CAP, TIMELINE_KEEP } from "./timelineCompaction";

/** French typography's no-break space, inside « » and before a colon. */
const NBSP = " ";

/**
 * INF-15288: the Activity lines a task's own writers save - a link, an
 * interrupt, a turn's problem, a hold and its end, a close and a drop -
 * and the lines about another task read in the window's language, while
 * the English agents read stays as it was. Written through the writers and
 * read through the record's own read, as the window reads it.
 */
function setup() {
  const db = openInMemoryDatabase();
  let now = 1_000_000;
  const tasks = new TaskService({ db, now: () => (now += 60_000), strict: true });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => now,
    coalesceMs: 0,
    timeline: new TaskTimeline({ tasks }),
  });
  return { tasks, detail: (id: string): TaskDetail => protocol.detail(id), at: () => now };
}

/**
 * The summary of each event's timeline reading, which the record draws as
 * that event's Activity line (`record.frame.js`, `source.entry.summary`).
 */
const summaries = (detail: TaskDetail): Map<number, string> =>
  new Map(
    (detail.timeline ?? []).flatMap(({ entry }) =>
      [
        ...(entry.content.ref.source === "task-event" ? [entry.content.ref.eventId] : []),
        ...entry.aliases
          .filter((id) => /^task-event:\d+$/.test(id))
          .map((id) => Number(id.slice("task-event:".length))),
      ].map((id) => [id, entry.summary] as const),
    ),
  );

/**
 * Every line of the record's Activity in time order, folded ones included,
 * but the task's own creation and start, which INF-15271 words.
 */
const lines = (detail: TaskDetail): TaskActivityLine[] =>
  detail.activityLog
    .flatMap((row) => [row, ...(row.folded ?? [])])
    .filter((line) => line.from || (line.kind !== "created" && line.kind !== "dispatched"))
    .sort((a, b) => a.at - b.at || a.id - b.id);

describe("a record's saved Activity lines in the window's language (INF-15288)", () => {
  it("words a task's links, interrupt, problem, hold and drop, and the lines about the tasks it links to", () => {
    const { tasks, detail, at } = setup();
    const task = seedTask(tasks, {
      id: "release",
      title: "Check the practice release on both computers",
      status: "queued",
    });
    const followUp = seedTask(tasks, {
      id: "installer",
      title: "Sign the Windows installer",
      status: "queued",
    });
    const blocker = seedTask(tasks, {
      id: "linux",
      title: "Fix the Linux build",
      status: "queued",
    });
    const start = (id: string, assignee: string) =>
      tasks.starts.dispatch(id, {
        workspace: { repoDir: "", worktreeDir: "", branch: `inf/${id}` },
        accountId: null,
        assignee,
      });
    start(task.id, "crewmate 12");
    tasks.graph.link(followUp.id, task.id, "discovered-from", "crewmate");
    tasks.graph.link(blocker.id, task.id, "blocks", "firstmate");
    start(blocker.id, "crewmate 13");
    seedDelivery(
      tasks,
      blocker.id,
      { prNumber: 77, prUrl: "https://github.com/o/r/pull/77", changeLabel: "#77" },
      { kind: "pr_opened", text: "PR #77 https://github.com/o/r/pull/77" },
    );
    tasks.close(blocker.id, { status: "done", reason: "merged", actor: "host" });
    tasks.graph.unlink(blocker.id, task.id, "blocks", "firstmate");
    tasks.turns.recordInterrupt(task.id, {
      actor: "captain",
      mode: "interrupt",
      effect: "requested",
      via: "tool",
      decision: null,
    });
    tasks.turns.recordTurnFailure(task.id, "The model's server closed the connection.");
    tasks.turns.setActivity(task.id, "idle");
    const held = tasks.turns.hold(task.id, {
      until: at() + 3 * 60 * 60_000,
      reason: "the Windows runner is busy",
    });
    expect(held.ok).toBe(true);
    tasks.turns.hold(task.id, null);
    start(followUp.id, "crewmate 14");
    tasks.close(followUp.id, { status: "done", reason: "finished", actor: "host" });
    tasks.dropWithChildren(task.id, {
      reason: "The release moved to next week.",
      actor: "firstmate",
    });

    const record = detail(task.id);
    const saved = lines(record);
    const linux = blocker.key;
    const installer = followUp.key;
    // What agents read: the English each writer saved before it saved facts.
    expect(saved.map((line) => line.text)).toEqual([
      `follow-up filed: "Sign the Windows installer" (${installer})`,
      `waits for "Fix the Linux build" (${linux})`,
      `${linux}, which this task waits for, started.`,
      `${linux}, which this task waits for, opened pull request #77.`,
      `${linux}, which this task waits for, merged pull request #77.`,
      'no longer blocked by "Fix the Linux build"',
      "interrupt requested",
      "hit a problem: The model's server closed the connection.",
      "Held until its wait ends: the Windows runner is busy",
      "Hold lifted",
      `${installer}, filed by this task, started.`,
      `${installer}, filed by this task, finished.`,
      "dropped - The release moved to next week.",
    ]);
    for (const line of saved) expect(line.said && englishOf(line.said)).toBe(line.text);
    const worded = inLanguage("fr", () => wordedActivity(record));
    const french = lines(worded).map((line) => line.text);
    expect(french).toEqual([
      `tâche de suivi classée${NBSP}: «${NBSP}Sign the Windows installer${NBSP}» (${installer})`,
      `attend «${NBSP}Fix the Linux build${NBSP}» (${linux})`,
      `${linux}, que cette tâche attend, a démarré.`,
      `${linux}, que cette tâche attend, a ouvert la demande de tirage #77.`,
      `${linux}, que cette tâche attend, a fusionné la demande de tirage #77.`,
      `n’est plus bloquée par «${NBSP}Fix the Linux build${NBSP}»`,
      "interruption demandée",
      `a rencontré un problème${NBSP}: The model's server closed the connection.`,
      `Retenue jusqu’à la fin de son attente${NBSP}: the Windows runner is busy`,
      "Retenue levée",
      `${installer}, classée par cette tâche, a démarré.`,
      `${installer}, classée par cette tâche, est terminée.`,
      "écartée – The release moved to next week.",
    ]);
    // The record draws each line from its event's timeline reading, worded the same way.
    const drawn = summaries(worded);
    expect(lines(worded).map((line) => drawn.get(line.id))).toEqual(french);
  });
});

describe("a record's host lines in the window's language", () => {
  it("words a task's moves, its escalation and its compaction", () => {
    const { tasks, detail } = setup();
    // The task starts in a project of its own, so its move to Scratch is a real move.
    tasks.projects.ensureForRepo({ id: "harbour", name: "Harbour" }, "HAR");
    const umbrella = seedTask(tasks, {
      id: "umbrella",
      title: "Ship the practice release",
      status: "queued",
      repoId: "harbour",
    });
    const task = seedTask(tasks, {
      id: "release",
      title: "Check the practice release on both computers",
      status: "queued",
      repoId: "harbour",
    });
    const retry = seedTask(tasks, {
      id: "release-retry",
      title: "Check the practice release on both computers",
      status: "queued",
    });
    tasks.setParent(task.id, umbrella.id, "firstmate");
    tasks.setParent(task.id, null, "firstmate");
    tasks.turns.recordEscalation({
      from: { id: task.id, key: task.key },
      to: { id: retry.id, key: retry.key },
      attempt: 2,
      tier: "high",
    });
    const was = task.key;
    const scratch = tasks.projects.scratch();
    const moved = tasks.moveToProject(task.id, scratch.id, "firstmate");
    const chatty = seedTask(tasks, {
      id: "chatty",
      title: "Watch the nightly run",
      status: "queued",
    });
    for (let n = 1; n <= TIMELINE_CAP; n++)
      tasks.note(chatty.id, `run ${n} passed`, { news: true });

    const record = detail(task.id);
    const saved = lines(record).filter((line) => line.kind !== "note");
    expect(saved.map((line) => line.text)).toEqual([
      `now under "Ship the practice release" (${umbrella.key})`,
      "no longer under a parent",
      `moved to a stronger model (high) after the captain's review - continues as ${retry.key}`,
      `moved to ${scratch.name} as ${moved.key} (was ${was})`,
    ]);
    const retried = lines(detail(retry.id)).filter((line) => line.kind === "escalated");
    expect(retried.map((line) => line.text)).toEqual([
      `attempt 2 with a stronger model (high), after ${was}`,
    ]);
    const folded = lines(detail(chatty.id)).filter((line) => line.kind === "compacted");
    // Its creation and the notes past the cap, down to the timeline it keeps.
    const count = TIMELINE_CAP + 1 - TIMELINE_KEEP + 1;
    expect(folded.map((line) => line.text)).toEqual([`${count} earlier events folded`]);
    for (const line of [...saved, ...retried, ...folded])
      expect(line.said && englishOf(line.said)).toBe(line.text);

    const french = (id: string, kinds: string[]) => {
      const worded = inLanguage("fr", () => wordedActivity(detail(id)));
      const shown = lines(worded).filter((line) => kinds.includes(line.kind));
      const drawn = summaries(worded);
      expect(shown.map((line) => drawn.get(line.id))).toEqual(shown.map((line) => line.text));
      return shown.map((line) => line.text);
    };
    expect(french(task.id, ["moved", "escalated"])).toEqual([
      `fait désormais partie de «${NBSP}Ship the practice release${NBSP}» (${umbrella.key})`,
      "n’a plus de tâche parente",
      `passée à un modèle plus puissant (difficile) après la revue du capitaine – se poursuit sous ${retry.key}`,
      `déplacée vers ${scratch.name} sous ${moved.key} (auparavant ${was})`,
    ]);
    expect(french(retry.id, ["escalated"])).toEqual([
      `tentative 2 avec un modèle plus puissant (difficile), après ${was}`,
    ]);
    expect(french(chatty.id, ["compacted"])).toEqual([`${count} événements antérieurs repliés`]);
  });

  it("words a task's host notes, and keeps a long one's summary to its first line", () => {
    const { tasks, detail } = setup();
    const task = seedTask(tasks, {
      id: "release",
      title: "Check the practice release on both computers",
      status: "queued",
      startPolicy: "on-request",
      prompt: "Goal: The practice release passes.",
    });
    expect(tasks.starts.setQueued(task.id, "queue-task", { actor: "captain" }).ok).toBe(true);
    expect(tasks.starts.setQueued(task.id, "unqueue-task", { actor: "captain" }).ok).toBe(true);
    const why =
      "The installer needs a Windows runner.\nIt waits for the runner the release check uses.";
    tasks.note(
      task.id,
      said("recordNoteTaskFiledWhileWorking", {
        title: "Ship the practice release",
        key: "INF-7",
        why,
      }),
      { news: true },
    );

    const record = detail(task.id);
    const notes = lines(record).filter((line) => line.kind === "note");
    const filed = `filed while working on "Ship the practice release" (INF-7): ${why}`;
    expect(notes.map((line) => line.text)).toEqual([QUEUED_ACTIVITY, UNQUEUED_ACTIVITY, filed]);
    for (const line of notes) expect(line.said && englishOf(line.said)).toBe(line.text);
    const drawn = summaries(record);
    expect(notes.map((line) => drawn.get(line.id))).toEqual([
      QUEUED_ACTIVITY,
      UNQUEUED_ACTIVITY,
      'filed while working on "Ship the practice release" (INF-7): The installer needs a Windows runner.',
    ]);

    const worded = inLanguage("fr", () => wordedActivity(detail(task.id)));
    const shown = lines(worded).filter((line) => line.kind === "note");
    const filedFrench = `classée pendant le travail sur «${NBSP}Ship the practice release${NBSP}» (INF-7)${NBSP}: `;
    expect(shown.map((line) => line.text)).toEqual([
      "Vous avez mis cette tâche en attente. Elle démarre d’elle-même quand plus rien ne la retient.",
      "Vous avez remis cette tâche dans la réserve. Elle attend votre feu vert.",
      `${filedFrench}${why}`,
    ]);
    const frenchDrawn = summaries(worded);
    expect(shown.map((line) => frenchDrawn.get(line.id))).toEqual([
      shown[0]?.text,
      shown[1]?.text,
      `${filedFrench}The installer needs a Windows runner.`,
    ]);
  });
});
