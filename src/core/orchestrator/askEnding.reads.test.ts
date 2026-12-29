import type { Card } from "@shared/cards";
import type Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import { askEndingOf } from "./askEnding";

// INF-2249: the end-of-turn sweep must not reload the same ask for its
// root list, root lookup and membership. The captain's measured record
// had 33 open messages in 13 chains (tests/scale-check.test.ts).
function fixture() {
  const db = freshDatabase();
  let clock = 1_000;
  const now = () => ++clock;
  const tasks = new TaskService({ db, strict: true, now });
  const inbox = new InboxStore(db, { now });
  const cards: Card[] = [];
  const ending = askEndingOf(tasks, {
    values: () => cards,
    stored: (id) => cards.find((card) => card.id === id),
    shownAt: (card) => card.createdAt,
    seenCards: () => [],
  });
  const check = new AnswerDeliveryCheck({
    tasks,
    inbox,
    now,
    ending,
    raiseNotice: () => {
      throw new Error("Working asks need no missing-answer notice");
    },
    cardTitle: () => undefined,
  });
  const message = (id: string, task: string, text: string) => {
    tasks.capture.openAsk({ id, text });
    tasks.capture.attachAsk(id, task, "tool:steer_crewmate");
    tasks.capture.closeAsk(id, "closed");
    tasks.capture.setAskDelivery(id, "covered");
  };
  return { db, tasks, inbox, ending, check, message };
}

/** Count rows actually returned by SQLite, not calls to a particular helper. */
function askReads(db: Database.Database, run: () => void): string[] {
  const ids: string[] = [];
  const record = (source: string, row: unknown) => {
    if (/\bFROM captain_asks\b/i.test(source) && row && typeof row === "object" && "id" in row)
      ids.push(String(row.id));
  };
  for (const { source, rows } of statementsDuring(db, run).runs)
    for (const row of rows) record(source, row);
  return ids;
}

it("reads each ask once in a turn-end sweep and sees the next saved change", () => {
  const f = fixture();
  try {
    const groups: string[][] = [];
    outsideCensus(() => {
      for (let chain = 0; chain < 13; chain += 1) {
        const task = `work-${chain}`;
        seedTask(f.tasks, {
          id: task,
          title: `Investigate reported app stall ${chain}`,
          status: "running",
        });
        const ids = [`ask-${chain}`];
        if (chain < 10) ids.push(`detail-${chain}`, `clarification-${chain}`);
        for (const id of ids)
          f.message(
            id,
            task,
            "Trace the recorded stall, preserve current behavior, and show before/after timing.",
          );
        groups.push(ids);
      }
    });
    const expected = groups.flat();
    // Every message is its own thread (INF-6115): three messages about one
    // task are three threads.
    const before = f.ending.openThreads();
    expect(before.map((thread) => thread.ask.id)).toEqual(expected);
    expect(before.every((thread) => f.ending.state(thread).kind === "working")).toBe(true);
    const reads = askReads(f.db, () => f.check.endTurn({ asks: [], held: false, unread: [] }));
    expect(reads.toSorted()).toEqual(expected.toSorted());
    expect(f.inbox.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
    // No long-lived cache: just-accepted messages whose work completed leave the very next sweep.
    for (const id of groups[0]!) f.tasks.capture.acceptAnswer(id, "card-work-0-answer");
    f.tasks.close("work-0", { status: "done", reason: "answered", actor: "host" });
    f.check.sweep();
    expect(groups[0]!.map((id) => f.tasks.capture.getAsk(id)?.answerCardId)).toEqual(
      groups[0]!.map(() => "card-work-0-answer"),
    );
    expect(groups[0]!.every((id) => f.tasks.capture.getAsk(id)?.answeredAt !== null)).toBe(true);
    expect(f.ending.openThreads().map((thread) => thread.ask.id)).toEqual(groups.slice(1).flat());
  } finally {
    f.db.close();
  }
});

// INF-2249, rewritten for INF-6115 (every message is its own thread): the
// one read of open threads leaves out a message that ended - given its
// notice, or answered - and a message whose turn is still open unless the
// reply that reads it is still running; each thread is its message alone.
it("lists each unended message as its own thread, and an open turn only while it runs", () => {
  const f = fixture();
  try {
    seedTask(f.tasks, { id: "panels", title: "Plan personal panels", status: "running" });
    f.message("plan", "panels", "How could personal panels work?");
    f.message("detail", "panels", "Keep each panel isolated.");
    f.tasks.capture.openAsk({ id: "newest", text: "Also preserve keyboard navigation." });
    f.tasks.capture.attachAsk("newest", "panels", "tool:steer_crewmate");
    f.tasks.capture.setAskDelivery("detail", "unresolved");
    expect(f.ending.openThreads()).toEqual([f.ending.thread("plan")]);
    expect(f.ending.openThreads(true).map((thread) => thread.ask.id)).toEqual(["plan", "newest"]);
    f.tasks.capture.markAnswered("plan", "card-plan");
    f.tasks.capture.closeAsk("newest", "closed");
    expect(f.ending.openThreads()).toEqual([f.ending.thread("newest")]);
  } finally {
    f.db.close();
  }
});

it("walks only the messages whose work moved since the last turn's end", () => {
  const f = fixture();
  try {
    for (let n = 0; n < 6; n += 1) {
      seedTask(f.tasks, { id: `work-${n}`, title: `Work ${n}`, status: "running" });
      f.message(`first-${n}`, `work-${n}`, "Trace the stall.");
      f.message(`second-${n}`, `work-${n}`, "Show the timing.");
    }
    const walks = vi.spyOn(f.tasks.capture, "askCoverage");
    const walkedAtTurnEnd = () => {
      walks.mockClear();
      f.check.endTurn({ asks: [], held: false, unread: [] });
      return walks.mock.calls.flatMap(([ids]) => [...ids]).toSorted();
    };
    expect(walkedAtTurnEnd()).toHaveLength(12);
    expect(walkedAtTurnEnd()).toEqual([]);
    f.tasks.note("work-2", "Still tracing", { news: false, feed: false });
    expect(walkedAtTurnEnd()).toEqual(["first-2", "second-2"]);
    f.tasks.close("work-4", { status: "done", reason: "answered", actor: "host" });
    expect(walkedAtTurnEnd()).toEqual(["first-4", "second-4"]);
    expect(f.tasks.capture.getAsk("first-4")?.delivery).toBe("retrying");
    expect(f.tasks.capture.getAsk("second-4")?.delivery).toBe("retrying");
    // Attaching a message writes its task, so the task's other messages are read again too.
    f.message("newest", "work-0", "Name the cause.");
    expect(walkedAtTurnEnd()).toEqual(["first-0", "newest", "second-0"]);
  } finally {
    f.db.close();
  }
});

// The choice's work leaves the message's thread by a write to a task the
// thread never held, so only the card tells the turn's end to read it again.
it("reads a message again when the card its work was chosen on goes up on other work", () => {
  const f = fixture();
  try {
    const raise = (task: string) =>
      f.tasks.capture.recordCardRaised(task, { cardId: "plan", kind: "decision", title: "Plan" });
    seedTask(f.tasks, { id: "study", title: "Study the stall", status: "running" });
    seedTask(f.tasks, { id: "other", title: "Other work", status: "running" });
    f.message("m1", "study", "Find out why it stalls.");
    raise("study");
    seedTask(f.tasks, {
      id: "fix",
      title: "Fix the stall",
      status: "running",
      shape: { kind: "implement", basis: f.tasks.get("study")?.key },
    });
    f.tasks.capture.saveOrigin("fix", {
      kind: "chose",
      cardId: "plan",
      card: "Plan",
      choice: "Fix it",
    });
    f.tasks.close("study", { status: "done", reason: "answered", actor: "host" });
    const turnEnds = () => {
      f.check.endTurn({ asks: [], held: false, unread: [] });
      return f.tasks.capture.getAsk("m1")?.delivery;
    };
    expect(turnEnds()).toBe("covered");
    raise("other");
    expect(turnEnds()).toBe("retrying");
  } finally {
    f.db.close();
  }
});
