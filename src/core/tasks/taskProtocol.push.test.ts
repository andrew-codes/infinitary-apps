import {
  applyTaskBoardDelta,
  type TaskBoard,
  type TaskBoardDelta,
  taskBoardDeltaSchema,
  taskBoardSchema,
  taskDetailSchema,
} from "@shared/tasks";
import { describe, expect, it, vi } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import { onTurnAfterTimers } from "./taskProtocol";

/**
 * The task protocol (task-system P3, design section 9): the board pushes, the
 * change seam's one seq, and the wire events.
 */

describe("the task protocol (task-system P3)", () => {
  // INF-1348: separating the minute pass into turns must still publish one
  // final board, not let the board timer fire between registrations.
  it("holds an already queued board across sweep turns and sends the final saved state once", async () => {
    const f = taskProtocolFixture();
    f.tasks.create({
      id: "review",
      title: "Review release notes",
      prompt: "Compare the notes with the changes",
      repoId: "r1",
    });
    const release = f.protocol.holdPushes();
    const nested = f.protocol.holdPushes();
    for (const text of [
      "Checked the summaries.",
      "Compared the changes.",
      "The review is ready.",
    ]) {
      f.tasks.note("review", text, { news: false });
      await f.settle();
      expect(f.boards()).toHaveLength(0);
    }
    release();
    release();
    await f.settle();
    expect(f.boards()).toHaveLength(0);
    nested();
    await f.settle();
    expect(f.boards()).toEqual([f.protocol.board()]);
    const stopped = f.protocol.holdPushes();
    f.tasks.note("review", "No further changes.", { news: false });
    f.protocol.dispose();
    stopped();
    await f.settle();
    expect(f.boards()).toHaveLength(1);
    f.db.close();
  });

  it("pushes a snapshot after N mutations that equals a fresh board read, under one rising seq", async () => {
    const { tasks, protocol, boards, settle, tick, cards } = taskProtocolFixture();
    expect(tasks.boardSeq()).toBe(0);
    expect(protocol.board()).toMatchObject({ seq: 0, tasks: [], links: [] });

    // Eleven mutations of every shape the writer has.
    tasks.create({
      id: "a",
      title: "A",
      prompt: "p",
      repoId: "r1",
      intent: { goal: "g", userWords: "w" },
    });
    tick();
    tasks.create({ id: "b", title: "B", prompt: "p", repoId: null, blockedBy: ["a"] });
    tick();
    tasks.create({
      id: "c",
      title: "C",
      prompt: "p",
      repoId: null,
      parentId: "b",
      startPolicy: "on-request",
    });
    tick();
    tasks.starts.dispatch("a", {
      workspace: { repoDir: "/fleet/nimbus-api", worktreeDir: "/wt/a", branch: "fm/a" },
      accountId: null,
      assignee: "crewmate 1",
      model: { provider: "openai", id: "gpt-5" },
    });
    tick();
    tasks.turns.recordReport("a", { text: "Done the thing. Details follow." });
    tick();
    tasks.noteProgress("a", "halfway");
    tick();
    tasks.graph.link("c", "a", "related", "firstmate");
    tick();
    seedDelivery(
      tasks,
      "a",
      { prUrl: "https://x/pr/1", prNumber: 1 },
      { kind: "pr_opened", text: "PR #1", feed: true },
    );
    tick();
    tasks.close("a", {
      status: "done",
      reason: "landed",
      actor: "captain",
      delivery: { landedMode: "fast-forward" },
    });
    tick();
    tasks.capture.fileDecision({ id: "d", title: "Which way?", cardId: "card-d" });
    cards.push({
      id: "card-d",
      author: "firstmate",
      priority: 1,
      title: "Which way?",
      meta: "",
      body: "",
      actions: [{ id: "this-way", label: "This way", default: true }],
      status: "ready",
      createdAt: 1,
    });
    tick();
    tasks.updateFields("b", { priority: 0 }, "firstmate");
    await settle();

    const pushed = boards();
    expect(pushed.length).toBeGreaterThan(0);
    const last = pushed.at(-1) as TaskBoard;
    expect(last).toEqual(protocol.board());
    expect(taskBoardSchema.parse(last)).toEqual(last);
    expect(last.seq).toBe(tasks.boardSeq());
    expect(last.seq).toBe(11);
    for (let index = 1; index < pushed.length; index += 1) {
      expect((pushed[index] as TaskBoard).seq).toBeGreaterThan(
        (pushed[index - 1] as TaskBoard).seq,
      );
    }
    tick();
    tasks.updateFields("b", { title: "B2" }, "firstmate");
    expect(protocol.board().seq).toBe(12);
    expect(protocol.board().tasks.find((task) => task.id === "b")?.title).toBe("B2");
  });

  it("coalesces a burst into one push and bumps nothing for a write that changes nothing", async () => {
    const { tasks, boards, settle } = taskProtocolFixture();
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: null });
    tasks.create({ id: "b", title: "B", prompt: "p", repoId: null });
    tasks.turns.setActivity("a", "idle");
    await settle();
    expect(boards()).toHaveLength(1);
    expect(boards()[0]?.seq).toBe(3);
    tasks.setParent("a", null, "firstmate");
    tasks.updateFields("a", { title: "A" }, "firstmate");
    await settle();
    expect(tasks.boardSeq()).toBe(3);
    expect(boards()).toHaveLength(1);
  });

  it("commits a nested write as one change with one seq, and drops the change of a refused write", () => {
    const { tasks, changes } = taskProtocolFixture();
    tasks.create({ id: "origin", title: "Origin", prompt: "p", repoId: "r1" });
    changes.length = 0;
    // fileFollowup runs create + two links + a note inside one transaction.
    tasks.fileFollowup({
      id: "f",
      originId: "origin",
      title: "Follow-up",
      goal: "g",
      why: "found it",
      prompt: "p",
      blocksOrigin: true,
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]?.seq).toBe(2);
    expect([...(changes[0]?.taskIds ?? [])].sort()).toEqual(["f", "origin"]);
    expect(changes[0]?.events.map((event) => event.kind)).toEqual([
      "created",
      "linked",
      "note",
      "linked",
    ]);
    expect(() => tasks.graph.link("origin", "f", "blocks", "firstmate")).toThrow(/cycle/);
    expect(changes).toHaveLength(1);
    expect(tasks.boardSeq()).toBe(2);
  });

  it("emits task_event lines authored from the record and task_changed per touched row", async () => {
    const { tasks, events, tick, settle } = taskProtocolFixture();
    tasks.create({ id: "a", title: "Fix it", prompt: "p", repoId: "r1" });
    tasks.starts.dispatch("a", {
      workspace: { repoDir: "/fleet/nimbus-api", worktreeDir: "/wt/a", branch: "fm/a" },
      accountId: null,
      assignee: "crewmate 1",
    });
    tick();
    tasks.turns.recordReport("a", { text: "Steady as she goes. More later." });
    tick();
    tasks.noteProgress("a", "halfway");
    tick();
    tasks.turns.recordTurnFailure("a", "Connection error.");
    tick();
    tasks.close("a", {
      status: "done",
      reason: "landed",
      actor: "captain",
      delivery: { landedMode: "merge" },
    });
    await settle();
    const lines = events.flatMap((event) =>
      event.type === "task_event"
        ? [{ kind: event.kind, text: event.text, feed: event.feed, key: event.key }]
        : [],
    );
    expect(lines).toEqual([
      { kind: "created", text: 'created "Fix it"', feed: false, key: "NIA-1" },
      { kind: "dispatched", text: "Started", feed: true, key: "NIA-1" },
      {
        kind: "report",
        text: "Steady as she goes.",
        feed: true,
        key: "NIA-1",
      },
      { kind: "progress", text: "halfway", feed: false, key: "NIA-1" },
      {
        kind: "failed",
        // INF-14931: a failure the honest retry did not take tells the first mate.
        text: "Problem: could not reach the provider - your first mate is told",
        feed: true,
        key: "NIA-1",
      },
      { kind: "landed", text: "Merged", feed: true, key: "NIA-1" },
    ]);
    const changed = events.flatMap((event) => (event.type === "task_changed" ? [event] : []));
    expect(changed[0]).toEqual({
      type: "task_changed",
      taskId: "a",
      key: "NIA-1",
      kind: "work",
      status: "open",
      from: null,
      activity: null,
      // A work row that never routed has no served slot yet.
      tier: null,
      reviewOf: null,
      executionDeviceId: null,
      // Created under repository r1, so the crew stage grouped by project
      // seats its crewmate before the board names its project (INF-7762).
      projectId: "proj-r1",
      closedReason: null,
      seq: 1,
    });
    expect(changed.at(-1)).toMatchObject({ status: "done", activity: null, seq: 6 });
    // Every change carries the seq the board will show, in order.
    expect(changed.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("authors the decommission lines from the close, and a failed close as a task failure", async () => {
    const { tasks, events, settle } = taskProtocolFixture();
    for (const id of ["a", "b", "c"]) {
      tasks.create({ id, title: `T-${id}`, prompt: "p", repoId: null });
      tasks.starts.dispatch(id, {
        workspace: { repoDir: "", worktreeDir: `/wt/${id}`, branch: "" },
        accountId: null,
        assignee: "crewmate 1",
      });
    }
    tasks.close("a", {
      status: "done",
      reason: "landed",
      actor: "host",
      delivery: { landedMode: "merge" },
    });
    tasks.close("b", { status: "dropped", reason: "cancelled", actor: "captain" });
    tasks.close("c", { status: "dropped", reason: "failed", actor: "host", error: "boom" });
    tasks.create({ id: "d", title: "T-d", prompt: "p", repoId: null });
    tasks.dropWithChildren("d", { reason: "not needed", actor: "firstmate" });
    await settle();
    const lines = events.flatMap((event) =>
      event.type === "task_event" && event.feed ? [event.text] : [],
    );
    expect(lines).toContain("Merged");
    expect(lines).toContain("Stopped");
    // The feed says what a failure means; the raw error stays on the record.
    expect(lines).toContain("Failed: something went wrong - your first mate is told");
    expect(tasks.timeline("c").find((event) => event.kind === "failed")?.text).toBe("failed: boom");
    // The first mate's drop reads as its own sentence (INF-547: "Dropped: …",
    // the same sentence as its note).
    expect(lines).toContain("Dropped: not needed");
  });

  it("pushes on a purge and on a discarded spawn, with nothing left to describe", async () => {
    const { tasks, protocol, events, boards, settle } = taskProtocolFixture();
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: null });
    await settle();
    events.length = 0;
    tasks.archive.discardFailedSpawn("a");
    await settle();
    expect(events).toEqual([]);
    expect(boards().at(-1)?.tasks).toEqual([]);
    tasks.create({ id: "b", title: "B", prompt: "p", repoId: null });
    expect(tasks.archive.purge()).toBe(1);
    await settle();
    expect(boards().at(-1)).toEqual(protocol.board());
    expect(protocol.board().tasks).toEqual([]);
    // The sequence keeps rising through a purge: a client must not mistake
    // the emptied board for an older one.
    expect(tasks.boardSeq()).toBe(4);
  });

  it("stops pushing once disposed", async () => {
    const { tasks, protocol, boards, settle } = taskProtocolFixture();
    protocol.dispose();
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: null });
    await settle();
    expect(boards()).toEqual([]);
  });
});

/**
 * The delta carrier (task-system P5, design section 9.1). The acceptance
 * the build plan names: the delta and a full snapshot converge - applying
 * every pushed delta onto the last pushed snapshot yields the board a fresh
 * read returns, after mutations of every shape, under the same rising seq.
 */
describe("the delta carrier (task-system P5)", () => {
  /** Folds every push in order onto the client's board, as the executor does. */
  function followed(carried: { channel: string; payload: unknown }[]): {
    board: TaskBoard | null;
    gaps: number;
    snapshots: number;
    deltas: number;
  } {
    let board: TaskBoard | null = null;
    let gaps = 0;
    let snapshots = 0;
    let deltas = 0;
    for (const push of carried) {
      if (push.channel === "inf:tasks") {
        board = push.payload as TaskBoard;
        snapshots += 1;
        continue;
      }
      deltas += 1;
      const next: TaskBoard | null = board
        ? applyTaskBoardDelta(board, push.payload as TaskBoardDelta)
        : null;
      if (next === null) gaps += 1;
      else board = next;
    }
    return { board, gaps, snapshots, deltas };
  }

  it("pushes a snapshot first, then deltas, and the two converge on the fresh read", async () => {
    const { tasks, protocol, carried, deltas, settle, tick, cards } = taskProtocolFixture();
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: "r1" });
    await settle();
    expect(carried().map((push) => push.channel)).toEqual(["inf:tasks"]);

    // Every shape of mutation, each settling into its own push.
    const steps: (() => void)[] = [
      () => tasks.create({ id: "b", title: "B", prompt: "p", repoId: null, blockedBy: ["a"] }),
      () =>
        tasks.create({
          id: "c",
          title: "C",
          prompt: "p",
          repoId: null,
          parentId: "b",
          startPolicy: "on-request",
        }),
      () =>
        tasks.starts.dispatch("a", {
          workspace: { repoDir: "/fleet/nimbus-api", worktreeDir: "/wt/a", branch: "fm/a" },
          accountId: null,
          assignee: "crewmate 1",
          model: { provider: "openai", id: "gpt-5" },
        }),
      () => tasks.turns.recordReport("a", { text: "Done the thing. Details follow." }),
      () => tasks.graph.link("c", "a", "related", "firstmate"),
      () => tasks.graph.unlink("c", "a", "related", "firstmate"),
      () =>
        seedDelivery(
          tasks,
          "a",
          { prUrl: "https://x/pr/1", prNumber: 1 },
          { kind: "pr_opened", text: "PR #1", feed: true },
        ),
      // Closing a releases b: b's derived flags change with no write of its own.
      () =>
        tasks.close("a", {
          status: "done",
          reason: "landed",
          actor: "captain",
          delivery: { landedMode: "fast-forward" },
        }),
      () => {
        tasks.capture.fileDecision({ id: "d", title: "Which way?", cardId: "card-d" });
        cards.push({
          id: "card-d",
          author: "firstmate",
          priority: 1,
          title: "Which way?",
          meta: "",
          body: "",
          actions: [{ id: "this-way", label: "This way", default: true }],
          status: "ready",
          createdAt: 1,
        });
      },
      () => tasks.updateFields("b", { priority: 0 }, "firstmate"),
      () => tasks.setParent("c", null, "firstmate"),
      () => tasks.archive.discardFailedSpawn("c"),
    ];
    for (const step of steps) {
      tick();
      step();
      await settle();
      const client = followed(carried());
      expect(client.gaps).toBe(0);
      expect(client.board).toEqual(protocol.board());
    }
    const client = followed(carried());
    expect(client.deltas).toBeGreaterThanOrEqual(steps.length - 2);
    // Rows vanished (the discard): that push was a snapshot again.
    expect(client.snapshots).toBe(2);
    expect(carried().at(-1)?.channel).toBe("inf:tasks");
    for (const delta of deltas()) {
      expect(taskBoardDeltaSchema.parse(delta)).toEqual(delta);
      expect(delta.seq).toBeGreaterThan(delta.baseSeq);
    }
    const seqs = carried().map((push) => (push.payload as { seq: number }).seq);
    for (let index = 1; index < seqs.length; index += 1) {
      const push = carried()[index] as { channel: string; payload: unknown };
      if (push.channel === "inf:tasks:delta") {
        expect((push.payload as TaskBoardDelta).baseSeq).toBe(seqs[index - 1]);
      }
    }
    expect(client.board?.seq).toBe(tasks.boardSeq());
  });

  // #356: a view on a slow link must not take the whole board on every
  // write, so a board of any size pushes only what changed.
  it("pushes a small board's changes as deltas from the second push, and rebases after a purge", async () => {
    const f = taskProtocolFixture();
    f.tasks.create({ id: "a", title: "A", prompt: "p", repoId: null });
    await f.settle();
    f.tasks.create({ id: "b", title: "B", prompt: "p", repoId: null });
    await f.settle();
    expect(f.carried().map((push) => push.channel)).toEqual(["inf:tasks", "inf:tasks:delta"]);
    expect(
      f
        .deltas()
        .at(-1)
        ?.upserts.map((task) => task.id),
    ).toEqual(["b"]);
    expect(followed(f.carried()).board).toEqual(f.protocol.board());
    f.tasks.archive.purge();
    await f.settle();
    expect(f.carried().at(-1)).toMatchObject({
      channel: "inf:tasks",
      payload: { tasks: [], links: [] },
    });
    f.tasks.create({ id: "c", title: "C", prompt: "p", repoId: null });
    await f.settle();
    expect(f.carried().at(-1)?.channel).toBe("inf:tasks:delta");
    expect(followed(f.carried()).board).toEqual(f.protocol.board());
  });

  it("says what a record moved from on task_changed, once per transition", async () => {
    const { tasks, events, tick } = taskProtocolFixture();
    const changed = () =>
      events
        .filter((event) => event.type === "task_changed")
        .map((event) => (event.type === "task_changed" ? event : null))
        .filter((event) => event !== null);
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: "r1" });
    expect(changed().at(-1)).toMatchObject({ kind: "work", status: "open", from: null });
    tick();
    tasks.starts.dispatch("a", {
      workspace: { repoDir: "/fleet/nimbus-api", worktreeDir: "/wt/a", branch: "fm/a" },
      accountId: null,
      assignee: "crewmate 1",
    });
    expect(changed().at(-1)).toMatchObject({ status: "active", from: "open", closedReason: null });
    tick();
    tasks.turns.setActivity("a", "idle");
    expect(changed().at(-1)).toMatchObject({ status: "active", from: "active" });
    tick();
    tasks.close("a", {
      status: "done",
      reason: "landed",
      actor: "captain",
      delivery: { landedMode: "merge" },
    });
    expect(changed().at(-1)).toMatchObject({
      status: "done",
      from: "active",
      closedReason: "landed",
    });
    tick();
    tasks.placement.markWorkspaceRemoved("a");
    expect(changed().at(-1)).toMatchObject({
      status: "done",
      from: "done",
      closedReason: "landed",
    });
    tick();
    tasks.create({ id: "f", title: "F", prompt: "p", repoId: null, status: "active" });
    tasks.close("f", { status: "dropped", reason: "failed", actor: "host", error: "boom" });
    expect(changed().at(-1)).toMatchObject({
      status: "dropped",
      from: "active",
      closedReason: "failed",
    });
  });

  // INF-16804: on a record the captain's size, the start's first push built
  // its board and wrote it whole for the connection on one turn of the main
  // thread, about 180 ms of processor time on hosted Linux.
  describe("a push sent on a turn after its build", () => {
    /** A fixture whose built boards wait for the test to send them. */
    const sentByHand = () => {
      const sends: (() => void)[] = [];
      const f = taskProtocolFixture({
        sendTurn: (run) => {
          sends.push(run);
          return () => {
            const at = sends.indexOf(run);
            if (at >= 0) sends.splice(at, 1);
          };
        },
      });
      const sendAll = () => {
        for (let run = sends.shift(); run; run = sends.shift()) run();
      };
      return { ...f, sends, sendAll };
    };

    it("sends nothing on the turn it builds the board, and the board it built on the next", async () => {
      const f = sentByHand();
      f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
      await f.settle();
      expect(f.carried()).toEqual([]);
      expect(f.sends).toHaveLength(1);
      f.sendAll();
      expect(f.boards()).toEqual([f.fresh()]);
      f.protocol.dispose();
      f.db.close();
    });

    it("sends a built board still waiting before the next push's, so each delta applies", async () => {
      const f = sentByHand();
      f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
      await f.settle();
      f.tasks.create({
        id: "changes",
        title: "List the changes",
        prompt: "List them",
        repoId: "r1",
      });
      await f.settle();
      expect(f.carried().map((push) => push.channel)).toEqual(["inf:tasks"]);
      expect(f.sends).toHaveLength(1);
      f.sendAll();
      expect(f.carried().map((push) => push.channel)).toEqual(["inf:tasks", "inf:tasks:delta"]);
      const client = followed(f.carried());
      expect(client.gaps).toBe(0);
      expect(client.board).toEqual(f.fresh());
      f.protocol.dispose();
      f.db.close();
    });

    // #356's rebase: rows that vanished push the board whole again.
    it("sends the board whole after rows vanish while a built board waits", async () => {
      const f = sentByHand();
      f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
      await f.settle();
      f.sendAll();
      f.tasks.create({
        id: "changes",
        title: "List the changes",
        prompt: "List them",
        repoId: "r1",
      });
      await f.settle();
      f.tasks.archive.purge();
      await f.settle();
      f.sendAll();
      expect(f.carried().map((push) => push.channel)).toEqual([
        "inf:tasks",
        "inf:tasks:delta",
        "inf:tasks",
      ]);
      expect(f.boards().at(-1)?.tasks).toEqual([]);
      expect(followed(f.carried()).board).toEqual(f.fresh());
      f.protocol.dispose();
      f.db.close();
    });

    it("sends no built board once disposed", async () => {
      const f = sentByHand();
      f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
      await f.settle();
      f.protocol.dispose();
      expect(f.sends).toEqual([]);
      expect(f.carried()).toEqual([]);
      f.db.close();
    });

    // The freeze recorder's heartbeat is a 10 ms interval
    // (`docs/freeze-recorder.md`): a stall is the time between two beats, so
    // each 30 ms stretch here is one that a beat must close.
    it("sends behind the beat the build kept waiting, and lets one run before the turn the send asks for", async () => {
      const busy = (ms: number) => {
        const end = performance.now() + ms;
        while (performance.now() < end);
      };
      const ran: string[] = [];
      const beat = setInterval(() => ran.push("beat"), 10);
      await new Promise<void>((answered) => {
        setTimeout(() => {
          ran.push("build");
          busy(30);
          onTurnAfterTimers(() => {
            ran.push("send");
            busy(30);
            setImmediate(() => {
              ran.push("answer");
              answered();
            });
          });
        }, 0);
      });
      clearInterval(beat);
      expect(ran.slice(ran.indexOf("build"))).toEqual(["build", "beat", "send", "beat", "answer"]);
    });
  });
});

// INF-3453: the first board push read and viewed every row the board shows
// in one stretch of the main thread, and on a long record's week that one
// stretch was past the freeze line. It is built a part per turn instead.
describe("a board pushed from nothing", () => {
  /** A fixture whose board parts wait for the test to run each turn. */
  const turnByTurn = (options: Parameters<typeof taskProtocolFixture>[0] = {}) => {
    const turns: (() => void)[] = [];
    const f = taskProtocolFixture({
      ...options,
      nextTurn: (run) => {
        turns.push(run);
        return () => {
          const at = turns.indexOf(run);
          if (at >= 0) turns.splice(at, 1);
        };
      },
    });
    const next = () => {
      const run = turns.shift();
      if (!run) throw new Error("No part of the board waits for a turn.");
      run();
    };
    return { ...f, turns, next };
  };

  it("takes a turn for each part, and pushes the rows written between them", async () => {
    const f = turnByTurn();
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    await f.settle();
    expect(f.turns).toHaveLength(1);
    f.next();
    // Written after the parts read the rows the board shows.
    f.tasks.create({ id: "changes", title: "List the changes", prompt: "List them", repoId: "r1" });
    let parts = 1;
    while (f.turns.length > 0) {
      expect(f.boards()).toEqual([]);
      f.next();
      parts += 1;
    }
    expect(parts).toBeGreaterThan(2);
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    expect(
      f
        .boards()[0]
        ?.tasks.map((task) => task.id)
        .sort(),
    ).toEqual(["changes", "notes"]);
    f.protocol.dispose();
    f.db.close();
  });

  it("answers a read between the parts with the whole board at once, and still pushes it", async () => {
    const f = turnByTurn();
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    await f.settle();
    f.next();
    expect(f.protocol.board()).toEqual(f.fresh());
    expect(f.turns).toEqual([]);
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  // INF-15928: a window's first read as the app started finished the parts
  // at once, and on a long record that one read held the main thread 340 ms
  // on hosted Linux.
  it("answers a window's read once every part ran on a turn of its own", async () => {
    const f = turnByTurn({ boardPage: 2 });
    for (const id of ["notes", "changes", "summary", "review", "send"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    let answer: TaskBoard | undefined;
    const read = f.protocol.boardRead().then((board) => {
      answer = board;
    });
    // The push the writes asked for comes due while the read waits.
    await f.settle();
    let turns = 0;
    let pushedBeforeAnswer = 0;
    while (answer === undefined && turns < 50) {
      expect(f.turns).toHaveLength(1);
      pushedBeforeAnswer = f.boards().length;
      f.next();
      turns += 1;
      await f.settle();
    }
    await read;
    // Pages read, the join, pages viewed, then the answer.
    expect(turns).toBeGreaterThan(3);
    // The last part's turn pushed the board; the answer came on a turn after it.
    expect(pushedBeforeAnswer).toBe(1);
    expect(answer).toEqual(f.fresh());
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  // INF-16804: at the app's start the window's answer and the sending of the
  // first push each waited for a turn of their own, got the same one, and on
  // a record the captain's size held the main thread about 190 ms on hosted
  // Linux.
  it("answers a window's read on a turn after the push its last part built is sent", async () => {
    const sends: (() => void)[] = [];
    const f = turnByTurn({
      boardPage: 2,
      sendTurn: (run) => {
        sends.push(run);
        return () => {
          const at = sends.indexOf(run);
          if (at >= 0) sends.splice(at, 1);
        };
      },
    });
    for (const id of ["notes", "changes", "summary"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    let answer: TaskBoard | undefined;
    const read = f.protocol.boardRead().then((board) => {
      answer = board;
    });
    // The push the writes asked for comes due while the read waits.
    await f.settle();
    for (let turn = 0; turn < 50 && sends.length === 0; turn += 1) {
      f.next();
      await f.settle();
    }
    expect(sends).toHaveLength(1);
    expect(f.turns).toEqual([]);
    expect(answer).toBeUndefined();
    sends.shift()?.();
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    expect(answer).toBeUndefined();
    expect(f.turns).toHaveLength(1);
    f.next();
    await read;
    expect(answer).toEqual(f.fresh());
    f.protocol.dispose();
    f.db.close();
  });

  // INF-17207: a view's read heard behind a presentation pass was answered on
  // the pass's own turn, and with nine crewmates starting the two were one
  // stall of 267 ms on hosted Linux. The beat is the freeze recorder's, a 10 ms
  // interval, so one between the two is what keeps them apart.
  it("answers a read of a built board behind the beat the work before it kept waiting", async () => {
    const f = taskProtocolFixture({ sendTurn: onTurnAfterTimers });
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    // The push the write asked for is out, so the read's board is the next one built.
    await expect.poll(() => f.carried()).toHaveLength(1);
    const ran: string[] = [];
    const beat = setInterval(() => ran.push("beat"), 10);
    const board = vi.spyOn(f.protocol, "board").mockImplementationOnce((read) => {
      ran.push("answer");
      return f.protocol.board(read);
    });
    const answer = await new Promise<TaskBoard>((resolve) => {
      setTimeout(() => {
        ran.push("pass");
        const end = performance.now() + 30;
        while (performance.now() < end);
        setImmediate(() => resolve(f.protocol.boardRead()));
      }, 0);
    });
    clearInterval(beat);
    board.mockRestore();
    expect(ran.slice(ran.indexOf("pass"))).toEqual(["pass", "beat", "answer"]);
    expect(answer).toEqual(f.fresh());
    f.protocol.dispose();
    f.db.close();
  });

  it("answers a read of a built board only once the push built before it is sent", async () => {
    const sends: (() => void)[] = [];
    const f = taskProtocolFixture({
      sendTurn: (run) => {
        sends.push(run);
        return () => {
          const at = sends.indexOf(run);
          if (at >= 0) sends.splice(at, 1);
        };
      },
    });
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    await f.settle();
    expect(sends).toHaveLength(1);
    let answer: TaskBoard | undefined;
    const read = f.protocol.boardRead().then((board) => {
      answer = board;
    });
    await f.settle();
    // The push alone waits for a turn: the read asks for none until it is sent.
    expect(sends).toHaveLength(1);
    sends.shift()?.();
    expect(f.boards()).toEqual([f.fresh()]);
    await f.settle();
    expect(answer).toBeUndefined();
    expect(sends).toHaveLength(1);
    sends.shift()?.();
    await read;
    expect(answer).toEqual(f.fresh());
    f.protocol.dispose();
    f.db.close();
  });

  it("answers a read whose board the rows vanishing called off with the board built again", async () => {
    const f = turnByTurn({ boardPage: 2 });
    for (const id of ["notes", "changes", "summary"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    let answer: TaskBoard | undefined;
    const read = f.protocol.boardRead().then((board) => {
      answer = board;
    });
    f.next();
    f.tasks.archive.purge();
    f.tasks.create({ id: "late", title: "Send the notes", prompt: "Send them", repoId: "r1" });
    for (let turn = 0; turn < 50 && answer === undefined; turn += 1) {
      await Promise.resolve();
      if (f.turns.length > 0) f.next();
      else await f.settle();
    }
    await read;
    expect(answer).toEqual(f.fresh());
    expect(answer?.tasks.map((task) => task.id)).toEqual(["late"]);
    f.protocol.dispose();
    f.db.close();
  });

  // INF-9305: on a slow Mac the part that read the week's rows, and the one
  // that viewed them, were each still past the freeze line on a long
  // record, so a turn takes at most a page of rows.
  it("reads and views at most a page of the rows it shows on each turn", async () => {
    const viewed: string[] = [];
    const f = turnByTurn({
      boardPage: 2,
      workPosture: (record) => {
        viewed.push(record.id);
        return { state: "idle", reason: "captain" };
      },
    });
    for (const id of ["notes", "changes", "summary", "review", "send"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    await f.settle();
    const getMany = vi.spyOn(f.tasks, "getMany");
    const read: number[] = [];
    const views: number[] = [];
    try {
      while (f.turns.length > 0) {
        getMany.mockClear();
        viewed.length = 0;
        f.next();
        read.push(getMany.mock.calls.reduce((rows, [ids]) => rows + ids.length, 0));
        views.push(viewed.length);
      }
    } finally {
      getMany.mockRestore();
    }
    expect(Math.max(...read)).toBe(2);
    expect(Math.max(...views)).toBe(2);
    expect(read.reduce((all, rows) => all + rows)).toBe(5);
    expect(views.reduce((all, rows) => all + rows)).toBe(5);
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  /** Two live tasks crewmates filed from work closed long before the week, which each row names (`foundOn`). */
  const filedFromOldWork = (f: ReturnType<typeof turnByTurn>, ends: number) => {
    const day = 24 * 60 * 60 * 1000;
    const origins = Array.from({ length: ends }, (_, at) => `origin-${at}`);
    for (const id of origins) {
      f.tasks.create({ id, title: `Survey ${id}`, prompt: "Survey it", repoId: "r1" });
      f.tasks.close(id, { status: "done", reason: "answered", actor: "captain" });
    }
    f.tick(30 * day);
    for (const id of ["notes", "changes"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    for (const [at, id] of origins.entries())
      f.tasks.graph.link(at % 2 ? "changes" : "notes", id, "discovered-from", "crewmate");
    return origins;
  };

  // INF-17647: every task at the other end of the shown rows' links was read in one turn.
  it("reads at most a page of the tasks at the other end of its links on each turn", async () => {
    const f = turnByTurn({ boardPage: 2 });
    const origins = filedFromOldWork(f, 5);
    await f.settle();
    const getMany = vi.spyOn(f.tasks, "getMany");
    const read: string[][] = [];
    try {
      while (f.turns.length > 0) {
        getMany.mockClear();
        f.next();
        read.push(getMany.mock.calls.flatMap(([ids]) => [...ids]));
      }
    } finally {
      getMany.mockRestore();
    }
    const [rows, ...ends] = read.filter((ids) => ids.length > 0);
    expect(rows).toEqual(["notes", "changes"]);
    expect(ends.map((ids) => ids.length)).toEqual([2, 2, 1]);
    expect(ends.flat().toSorted()).toEqual(origins);
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  it("builds nothing until the rows it reads are read ahead, and then a read and the push get the board", async () => {
    let ahead = () => {};
    const f = turnByTurn({
      readAhead: new Promise<void>((resolve) => {
        ahead = resolve;
      }),
    });
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    const read = f.protocol.boardRead();
    await f.settle();
    expect(f.turns).toEqual([]);
    expect(f.boards()).toEqual([]);
    // Written while it waits, so the board carries it too.
    f.tasks.create({ id: "changes", title: "List the changes", prompt: "List them", repoId: "r1" });
    ahead();
    await f.settle();
    expect(f.turns).toHaveLength(1);
    while (f.turns.length > 0) {
      f.next();
      await f.settle();
    }
    expect(await read).toEqual(f.fresh());
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  // INF-17647's follow-up: a phone push and the stalled batches look, read before the first
  // board, finished every part at once.
  it("answers a reader that cannot wait with nothing until every part ran on a turn of its own", async () => {
    const f = turnByTurn({ boardPage: 2 });
    for (const id of ["notes", "changes", "summary", "review", "send"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    expect(f.protocol.builtBoard()).toBeUndefined();
    expect(f.turns).toHaveLength(1);
    let turns = 0;
    while (f.turns.length > 0) {
      expect(f.protocol.builtBoard()).toBeUndefined();
      expect(f.turns).toHaveLength(1);
      f.next();
      turns += 1;
    }
    expect(turns).toBeGreaterThan(3);
    expect(f.protocol.builtBoard()).toEqual(f.fresh());
    expect(f.turns).toEqual([]);
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  it("starts the build again for a reader that cannot wait once the rows vanish wholesale", async () => {
    const f = turnByTurn();
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    f.tasks.close("notes", { status: "dropped", reason: "cancelled", actor: "host" });
    expect(f.protocol.board()).toEqual(f.fresh());
    f.turns.length = 0;
    expect(f.protocol.builtBoard()).toEqual(f.fresh());
    expect(f.turns).toEqual([]);
    f.tasks.archive.purge();
    expect(f.protocol.builtBoard()).toBeUndefined();
    expect(f.turns).toHaveLength(1);
    while (f.turns.length > 0) f.next();
    expect(f.protocol.builtBoard()).toEqual(f.fresh());
    expect(f.protocol.builtBoard()?.tasks).toEqual([]);
    await f.settle();
    expect(f.boards().at(-1)).toEqual(f.fresh());
    f.protocol.dispose();
    f.db.close();
  });

  // A window that asks for its projects as it opens finished the whole board at once.
  it("answers a window's projects once every part ran on a turn of its own", async () => {
    const f = turnByTurn({ boardPage: 2 });
    for (const id of ["notes", "changes", "summary"])
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    let answer: TaskBoard["projects"] | undefined;
    const read = f.protocol.projectsRead().then((projects) => {
      answer = projects;
    });
    await f.settle();
    let turns = 0;
    while (f.turns.length > 0) {
      expect(answer).toBeUndefined();
      f.next();
      turns += 1;
      await Promise.resolve();
    }
    await read;
    expect(turns).toBeGreaterThan(3);
    expect(answer).toEqual(f.fresh().projects);
    f.protocol.dispose();
    f.db.close();
  });

  // The rule below, for the turns that read the tasks at the other end of the
  // links: one to three such tasks, a page of one, each write on the first or
  // the last of them, after each turn. Split by the write, as the rule below
  // is: all 164 cases in one test ran past the unit cohort's 5 s limit on a
  // loaded Linux shard (INF-18742).
  describe("pushes the board a fresh read gives, whatever one write does to a linked task between its turns", () => {
    const writes: [string, (f: ReturnType<typeof turnByTurn>, end: string) => void][] = [
      ["the task removed", (f, end) => f.tasks.archive.discardFailedSpawn(end)],
      [
        "its link removed",
        (f, end) => {
          for (const link of f.tasks.graph.linksTo(end))
            f.tasks.graph.unlink(link.fromId, link.toId, link.type, "firstmate");
        },
      ],
      [
        "a second link to it added",
        (f, end) => {
          f.tasks.graph.link("changes", end, "related", "firstmate");
        },
      ],
      [
        "the task filed from it closed",
        (f, end) => {
          const filed = f.tasks.graph.linksTo(end)[0]?.fromId as string;
          f.tasks.close(filed, { status: "dropped", reason: "cancelled", actor: "captain" });
        },
      ],
    ];
    const pushed = () => new Promise((resolve) => setTimeout(resolve, 0));
    for (const [what, write] of writes)
      it(what, async () => {
        let cases = 0;
        for (let ends = 1; ends <= 3; ends += 1)
          for (const last of ends > 1 ? [false, true] : [false])
            for (let after = 0; ; after += 1) {
              const f = turnByTurn({ boardPage: 1 });
              try {
                const origins = filedFromOldWork(f, ends);
                await pushed();
                for (let turn = 0; turn < after && f.turns.length > 0; turn += 1) f.next();
                if (f.turns.length === 0) break;
                write(f, origins.at(last ? -1 : 0) as string);
                while (f.turns.length > 0) f.next();
                await pushed();
                const name = `${ends} linked, ${what} for the ${last ? "last" : "first"} after turn ${after}`;
                expect(f.boards(), name).toEqual([f.fresh()]);
                cases += 1;
              } finally {
                f.protocol.dispose();
                f.db.close();
              }
            }
        // Two pages read, the links, a page for each linked task, the counts, two pages viewed.
        const turns = (ends: number) => 2 + 1 + ends + 1 + 2;
        expect(cases).toBe(turns(1) + 2 * turns(2) + 2 * turns(3));
      });
  });

  // INF-9305's rule, checked on every case up to its bound: a board built
  // from nothing a page per turn, pushed once its last page is in, equals a
  // fresh read of the record, whatever one write lands between two of its
  // turns. The bound: one to five rows, a page of two, each write below on
  // the first or the last row, after each turn. Split by the write, so each
  // test's 43 cases, each on a fresh record, stay within a fifth of the unit
  // cohort's 5 s limit, the headroom its budget rule asks (docs/test-cohorts.md).
  describe("pushes the board a fresh read gives, whatever one write lands between its turns", () => {
    const writes: [
      string,
      (f: ReturnType<typeof turnByTurn>, target: string, moved: Set<string>) => void,
    ][] = [
      [
        "a task created",
        (f) =>
          f.tasks.create({
            id: "late",
            title: "Send the notes",
            prompt: "Send them",
            repoId: "r1",
          }),
      ],
      [
        "a part filed",
        (f, target) =>
          f.tasks.create({
            id: "part",
            title: "Check the links",
            prompt: "Check them",
            repoId: "r1",
            parentId: target,
          }),
      ],
      [
        "a task closed",
        (f, target) =>
          f.tasks.close(target, { status: "done", reason: "merged", actor: "captain" }),
      ],
      [
        "a task renamed",
        (f, target) => f.tasks.updateFields(target, { title: "Draft it again" }, "firstmate"),
      ],
      ["a task removed", (f, target) => f.tasks.archive.discardFailedSpawn(target)],
      // The start's first pass republishes every live row, the target's facts
      // moved; a row the build viewed before it is viewed again only if moved.
      [
        "a presentation pass",
        (f, target, moved) => {
          moved.add(target);
          f.protocol.refreshPresentation();
        },
      ],
    ];
    // The fixture pushes on a timer of no delay, so the timer after it has fired it.
    const pushed = () => new Promise((resolve) => setTimeout(resolve, 0));
    for (const [what, write] of writes)
      it(what, async () => {
        let cases = 0;
        for (let size = 1; size <= 5; size += 1) {
          const ids = Array.from({ length: size }, (_, at) => `draft-${at}`);
          for (const target of new Set([ids[0] as string, ids.at(-1) as string])) {
            for (let after = 0; ; after += 1) {
              const moved = new Set<string>();
              const f = turnByTurn({
                boardPage: 2,
                workPosture: (record) =>
                  moved.has(record.id)
                    ? { state: "active", reason: "turn" }
                    : { state: "idle", reason: "captain" },
              });
              try {
                for (const id of ids) {
                  f.tasks.create({ id, title: `Draft ${id}`, prompt: "Draft it", repoId: "r1" });
                  f.tick();
                }
                await pushed();
                for (let turn = 0; turn < after && f.turns.length > 0; turn += 1) f.next();
                if (f.turns.length === 0) break;
                write(f, target, moved);
                while (f.turns.length > 0) f.next();
                await pushed();
                expect(
                  f.boards(),
                  `${size} rows, ${what} on ${target} after turn ${after}`,
                ).toEqual([f.fresh()]);
                cases += 1;
              } finally {
                f.protocol.dispose();
                f.db.close();
              }
            }
          }
        }
        // The write after each turn of each board: three turns for one or two
        // rows (one target for one row), five for three or four, seven for
        // five; 258 cases over the six writes.
        expect(cases).toBe(3 + 2 * 3 + 2 * 5 + 2 * 5 + 2 * 7);
      });
  });

  // INF-15928: the start's first presentation pass, with no board built to
  // compare with, republishes every live row while the board is built; the
  // push after the build viewed every row again, which on a long record held
  // the main thread past the freeze line on hosted Linux.
  it("reads each row once when the start's presentation pass lands while it is built", async () => {
    const f = turnByTurn({ boardPage: 2 });
    const ids = ["notes", "changes", "summary", "review", "send"];
    for (const id of ids)
      f.tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
    await f.settle();
    f.next();
    f.protocol.refreshPresentation();
    expect(f.changes.at(-1)).toMatchObject({ republish: true });
    expect(f.changes.at(-1)?.taskIds.toSorted()).toEqual(ids.toSorted());
    // The push views again each row it reads again; a fresh read reads them too.
    const getMany = vi.spyOn(f.tasks, "getMany");
    let read: number;
    try {
      while (f.turns.length > 0) f.next();
      await f.settle();
      read = getMany.mock.calls.reduce((rows, [rowIds]) => rows + rowIds.length, 0);
    } finally {
      getMany.mockRestore();
    }
    // The three rows past the first page, and none of the five again.
    expect(read).toBe(3);
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  // The freeze journey on a slower hosted Linux machine: the start's first pass came just after
  // the board was built, and the next push viewed all 1,488 live rows again in one stretch of 246 ms.
  it("reads again only the rows whose facts moved when the start's presentation pass lands once it is built", async () => {
    const moved = new Set<string>();
    const ids = ["notes", "changes", "summary", "review", "send"];
    const f = turnByTurn({
      boardPage: 2,
      workPosture: (record) =>
        moved.has(record.id)
          ? { state: "active", reason: "turn" }
          : { state: "idle", reason: "captain" },
      earlierRun: (tasks) => {
        for (const id of ids)
          tasks.create({ id, title: `Draft the ${id}`, prompt: "Draft it", repoId: "r1" });
      },
    });
    expect(f.protocol.builtBoard()).toBeUndefined();
    while (f.turns.length > 0) f.next();
    expect(f.protocol.builtBoard()?.tasks).toHaveLength(ids.length);
    moved.add("review");
    const getMany = vi.spyOn(f.tasks, "getMany");
    let read: string[];
    try {
      f.protocol.refreshPresentation();
      expect(f.changes.at(-1)?.taskIds.toSorted()).toEqual(ids.toSorted());
      await f.settle();
      read = getMany.mock.calls.flatMap(([rowIds]) => rowIds);
    } finally {
      getMany.mockRestore();
    }
    expect(read).toEqual(["review"]);
    expect(f.boards()).toEqual([f.fresh()]);
    f.protocol.dispose();
    f.db.close();
  });

  it("starts again when the rows vanish wholesale between the parts", async () => {
    const f = turnByTurn();
    f.tasks.create({ id: "notes", title: "Draft the notes", prompt: "Draft them", repoId: "r1" });
    f.tasks.close("notes", { status: "dropped", reason: "cancelled", actor: "host" });
    await f.settle();
    f.next();
    f.tasks.archive.purge();
    expect(f.turns).toEqual([]);
    await f.settle();
    while (f.turns.length > 0) f.next();
    await f.settle();
    expect(f.boards()).toEqual([f.fresh()]);
    expect(f.boards()[0]?.tasks).toEqual([]);
    f.protocol.dispose();
    f.db.close();
  });
});

describe("provenance events on the wire (R2)", () => {
  it("keeps a decision record off the detail read and the task_event stream, but not steers", async () => {
    const { tasks, protocol, events, settle, tick, clock } = taskProtocolFixture();
    tasks.create({ id: "a", title: "A", prompt: "p", repoId: "r1" });
    tick();
    tasks.turns.recordDecision({
      schema: 1,
      decision: "fm-1",
      startedAt: clock(),
      endedAt: clock(),
      producer: {
        actor: "firstmate",
        role: "firstmate",
        model: null,
        accountId: null,
        thinkingLevel: null,
      },
      contract: { version: "2.7", promptSha: null, toolsSha: null },
      trigger: "captain",
      served: null,
      disposition: {
        outcome: "clean",
        error: null,
        inbox: "none",
        asks: [],
        toolCalls: [],
        cards: [],
        tasks: ["a"],
        verdict: null,
        outcomeId: null,
        handoffInboxId: null,
      },
    });
    tick();
    tasks.turns.recordSteer("a", {
      text: "use the users endpoint",
      actor: "firstmate",
      outcome: "mid-turn",
      via: "tool",
      decision: "fm-1",
      cardId: null,
      inboxId: 7,
    });
    await settle();

    expect(tasks.timeline("a").map((event) => event.kind)).toEqual([
      "created",
      "decided",
      "steered",
    ]);
    const detail = taskDetailSchema.parse(protocol.detail("a"));
    expect(detail.events.map((event) => event.kind)).toEqual(["created", "steered"]);
    const streamed = events.flatMap((event) => (event.type === "task_event" ? [event.kind] : []));
    expect(streamed).not.toContain("decided");
    expect(streamed).toContain("steered");
  });

  it("publishes a computer going from out of reach to connecting as a presentation change, with no record write", async () => {
    let place: import("@shared/tasks").TaskPlace = {
      name: "Mac mini",
      where: "on Mac mini",
      reach: "out-of-reach",
    };
    const f = taskProtocolFixture({ place: () => place });
    f.tasks.create({ id: "t", title: "On the mini", prompt: "p", repoId: "r1" });
    await f.settle();
    f.protocol.refreshPresentation();
    expect(f.protocol.board().tasks[0]?.place).toMatchObject({ reach: "out-of-reach" });
    // The connection starts being made: the services call this at once on a connection change.
    place = { name: "Mac mini", where: "on Mac mini", reach: "connecting" };
    expect(f.protocol.refreshPresentation()).toBe(true);
    const row = f.protocol.board().tasks[0]?.place;
    // Protocol 9 publishes the core reach value without compatibility flags.
    expect(row).toMatchObject({ reach: "connecting" });
    f.protocol.dispose();
    f.db.close();
  });
});
