import { describe, expect, it } from "vitest";
import { type Card, MERGE_HELD_MARK } from "./cards";
import { nowGroupOf, nowGroupsOf, taskStatusWord } from "./nowPanel";
import type { RequiredActionStatus } from "./requiredActions";
import { taskStatusOf } from "./taskPresentation";
import type { TaskView } from "./tasks";
import { presentBoard } from "./taskWaiting";

function task(overrides: Partial<TaskView> = {}): TaskView {
  return {
    id: "t1",
    key: "SCR-1",
    projectId: "scratch",
    parentId: null,
    kind: "work",
    title: "A task",
    goal: null,
    priority: 2,
    status: "open",
    activity: null,
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: true },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 0,
    startedAt: null,
    closedAt: null,
    ...overrides,
  };
}

const needsYou = { blocked: false, held: false, needsYou: true, ready: false };

describe("nowGroupOf", () => {
  // INF-2062: started work back in the backlog sits in Backlog until a card waits on the captain.
  it("puts started work that went back to the backlog in Backlog, unless its card waits", () => {
    const parked = task({ status: "active", activity: "idle", startedAt: 5, backlogSince: 9 });
    expect(nowGroupOf(parked)).toBe("backlog");
    expect(nowGroupOf({ ...parked, waitingCardId: "card-1" })).toBe("waiting");
    expect(nowGroupOf({ ...parked, backlogSince: undefined })).toBe("working");
  });
  it("INF-476 puts minimized notes on their own task row, including done work, without changing its operational waiting", () => {
    const note: Card = {
      id: "launch-note",
      taskId: "t1",
      author: "firstmate",
      priority: 20,
      title: "The launch review is ready",
      meta: "firstmate",
      body: "<p>The review stays beside Friday’s launch.</p>",
      actions: [],
      status: "ready",
      createdAt: 1000,
      minimized: true,
    };
    const original = task({ status: "done", closedAt: 1000 });
    const board = { seq: 1, at: 1000, projects: [], tasks: [original], links: [] };
    const projected = presentBoard(board, [note]);
    expect(projected.tasks).toHaveLength(1);
    expect(projected.tasks[0]).toMatchObject({
      id: original.id,
      key: original.key,
      status: "done",
      waitingCardId: null,
      minimizedCardId: note.id,
    });
    expect(nowGroupOf(projected.tasks[0]!)).toBe("waiting");
    expect(board.tasks[0]).toBe(original);
    expect(nowGroupOf(presentBoard(board, [{ ...note, minimized: undefined }]).tasks[0]!)).toBe(
      "landed",
    );
    const { taskId: _task, ...standalone } = note;
    const alone = presentBoard({ ...board, tasks: [] }, [standalone]);
    expect(alone.tasks).toHaveLength(1);
    expect(alone.tasks[0]).toMatchObject({ key: "", title: note.title, minimizedCardId: note.id });
    expect(nowGroupOf(alone.tasks[0]!)).toBe("waiting");
  });
  // INF-1293 approved rule: work and author-owed replies outrank putting a
  // card aside, without hiding a separate ready choice or changing the mark.
  it.each([
    { activity: "running", workPosture: undefined },
    { activity: "idle", workPosture: { state: "active", reason: "job" } },
    { activity: "idle", workPosture: { state: "active", reason: "guidance" } },
    { activity: "idle", workPosture: { state: "active", reason: "checks" } },
  ] as const)("keeps continuing work under Working: %j", (state) => {
    const original = task({ status: "active", minimizedCardId: "launch-update", ...state });
    const note: Card = {
      id: "launch-update",
      taskId: original.id,
      author: "firstmate",
      priority: 20,
      title: "The launch review continues",
      meta: "firstmate",
      body: "<p>Checking the launch.</p>",
      actions: [],
      status: "ready",
      createdAt: 1000,
      minimized: true,
    };
    const board = { seq: 1, at: 1000, projects: [], tasks: [original], links: [] };
    const projected = presentBoard(board, [note]);
    expect(nowGroupOf(projected.tasks[0]!)).toBe("working");
    expect(taskStatusWord(projected.tasks[0]!)).toBe("Working");
    expect(note.minimized).toBe(true);
    const choice = { ...note, id: "launch-choice", actions: [{ id: "go", label: "Launch" }] };
    const ready = presentBoard({ ...board, tasks: [{ ...original, waitingCardId: choice.id }] }, [
      note,
      choice,
    ]);
    expect(nowGroupOf(ready.tasks[0]!)).toBe("waiting");
    expect(taskStatusWord(ready.tasks[0]!)).toBe("Waiting on you");
    const required = presentBoard(
      {
        ...board,
        tasks: [
          {
            ...original,
            requiredAction: {
              cardId: "captain-action",
              state: "ready",
              result: "Approve the launch",
            } as const,
          },
        ],
      },
      [note],
    );
    expect(nowGroupOf(required.tasks[0]!)).toBe("waiting");
    expect(taskStatusWord(required.tasks[0]!)).toBe("Waiting on you");
  });

  it("keeps an unanswered minimized decision in Working while preserving a paused mark", () => {
    const original = task({
      status: "active",
      activity: "idle",
      workPosture: { state: "paused", reason: "access" },
    });
    const choice: Card = {
      id: "launch-choice",
      taskId: original.id,
      author: "firstmate",
      priority: 20,
      title: "Choose the launch day",
      meta: "firstmate",
      body: "<p>Choose a day.</p>",
      actions: [{ id: "go", label: "Friday" }],
      status: "ready",
      createdAt: 1000,
      minimized: true,
      awaiting: "answer",
    };
    const board = { seq: 1, at: 1000, projects: [], tasks: [original], links: [] };
    const projected = presentBoard(board, [choice]);
    expect(nowGroupOf(projected.tasks[0]!)).toBe("working");
    expect(taskStatusWord(projected.tasks[0]!)).toBe("Idle");
    expect(projected.tasks[0]!.workPosture).toEqual(original.workPosture);
    // A completed reply restores the original minimized-card rule, not a
    // new lifecycle rule for idle/finished notes.
    const answered = presentBoard(board, [{ ...choice, awaiting: undefined }]);
    expect(nowGroupOf(answered.tasks[0]!)).toBe("waiting");
    expect(choice.minimized).toBe(true);
  });

  it("puts anything that needs the captain first, whatever its status", () => {
    expect(nowGroupOf(task({ status: "open", waitingCardId: "ready", flags: needsYou }))).toBe(
      "waiting",
    );
    expect(
      nowGroupOf(
        task({ status: "active", activity: "idle", waitingCardId: "ready", flags: needsYou }),
      ),
    ).toBe("waiting");
    // needsYou wins even over an idle row with an open PR.
    expect(
      nowGroupOf(
        task({
          status: "active",
          activity: "idle",
          waitingCardId: "ready",
          flags: needsYou,
          delivery: { mode: "direct-pr", prUrl: "https://x/pr/1" },
        }),
      ),
    ).toBe("waiting");
    expect(
      nowGroupOf(
        task({ kind: "decision", status: "open", waitingCardId: "ready", flags: needsYou }),
      ),
    ).toBe("waiting");
    // A declaration alone is not a reachable decision (FI3-702).
    expect(
      nowGroupOf(task({ status: "active", activity: "idle", captainWait: true, flags: needsYou })),
    ).toBe("working");
  });

  it("maps the live statuses onto working, queued and backlog", () => {
    expect(nowGroupOf(task({ status: "active", activity: "running" }))).toBe("working");
    expect(nowGroupOf(task({ status: "active", activity: "interrupted" }))).toBe("working");
    expect(nowGroupOf(task({ status: "active", activity: "idle" }))).toBe("working");
    // An idle crewmate with unmerged work - an open PR that has not merged ...
    expect(
      nowGroupOf(
        task({
          status: "active",
          activity: "idle",
          delivery: { mode: "direct-pr", prUrl: "https://x/pr/1" },
        }),
      ),
    ).toBe("working");
    // ... or a report on a non-direct-pr worktree - stays working too.
    expect(
      nowGroupOf(
        task({
          status: "active",
          activity: "idle",
          delivery: { mode: "local-only" },
          outcomeSummary: "done",
        }),
      ),
    ).toBe("working");
    expect(
      nowGroupOf(
        task({
          status: "active",
          activity: "idle",
          delivery: { mode: "direct-pr" },
          outcomeSummary: "done",
        }),
      ),
    ).toBe("working");
    // Open work by its start policy: queued starts by itself, the backlog
    // waits for the captain's word. A blocker or a hold changes neither.
    expect(nowGroupOf(task({ status: "open" }))).toBe("queued");
    expect(
      nowGroupOf(
        task({
          status: "open",
          flags: { blocked: true, held: false, needsYou: false, ready: false },
        }),
      ),
    ).toBe("queued");
    expect(nowGroupOf(task({ status: "open", startPolicy: "on-request" }))).toBe("backlog");
    expect(
      nowGroupOf(
        task({
          status: "open",
          startPolicy: "on-request",
          flags: { blocked: false, held: true, needsYou: false, ready: false },
        }),
      ),
    ).toBe("backlog");
  });

  // The captain's choice on INF-8452's review (card-b7110f58-review-8452-r1):
  // a task handed to the first mate shows "under Working, marked first mate,
  // Start off", since starting it means asking the first mate to work on it
  // (the captain's message 7874).
  it("puts a task handed to the first mate under Working, and one not yet handed in Backlog", () => {
    expect(nowGroupOf(task({ startPolicy: "on-request", firstmate: "handed" }))).toBe("working");
    expect(nowGroupOf(task({ startPolicy: "on-request", firstmate: "assigned" }))).toBe("backlog");
    // A card that waits on the captain still comes first.
    expect(
      nowGroupOf(task({ startPolicy: "on-request", firstmate: "handed", waitingCardId: "c" })),
    ).toBe("waiting");
  });

  it("lists landed work and nothing else that closed", () => {
    expect(nowGroupOf(task({ status: "done", closedReason: "landed" }))).toBe("landed");
    expect(nowGroupOf(task({ status: "done", closedReason: "merged" }))).toBe("landed");
    expect(nowGroupOf(task({ status: "dropped", closedReason: "discarded" }))).toBeNull();
    // An answered question or a settled operation is not landed work.
    expect(nowGroupOf(task({ kind: "question", status: "done", closedReason: "answered" }))).toBe(
      null,
    );
    expect(nowGroupOf(task({ kind: "operation", status: "done", closedReason: "settled" }))).toBe(
      null,
    );
    expect(nowGroupOf(task({ kind: "decision", status: "done", closedReason: "answered" }))).toBe(
      null,
    );
  });
});

// The captain asked that a task show Waiting on you only when they have
// something to act on now: a step held on its waits (on other work, a tag
// or an event) and a merge card whose Merge waits on its crewmate's next
// card are queued or under the state that fits, never Waiting on you.
describe("waiting on you holds only what the captain can act on now", () => {
  const merge = {
    id: "merge",
    label: "Merge",
    variant: "primary",
    default: true,
    effect: { kind: "merge", after: "close" },
  } as const;
  const kept = JSON.stringify([merge]).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  // The merge card of a task whose newer version is not on it yet, as the
  // host keeps it: its Merge taken into the held line, Discard and the
  // app's Decline left.
  const heldMerge: Card = {
    id: "card-merge-kept-jobs",
    taskId: "t1",
    author: "crewmate",
    meta: "crewmate",
    priority: 30,
    title: "fix(home-move): keep kept jobs and task stops on the computer that runs them",
    body: `<p class="inf-panel" ${MERGE_HELD_MARK}="${kept}"><strong>A newer version was pushed after this card went up. Merge returns when this card shows the newer version.</strong></p><h3>Why</h3><p>Kept jobs stay listed where they run after a move.</p>`,
    actions: [
      {
        id: "discard",
        label: "Discard",
        variant: "secondary",
        effect: { kind: "settle", mode: "discard" },
      },
      { id: "app-decline", label: "None of these", variant: "secondary" },
    ],
    status: "ready",
    createdAt: 1000,
  };
  const readyMerge: Card = {
    ...heldMerge,
    body: "<h3>Why</h3><p>Kept jobs stay listed where they run after a move.</p>",
    actions: [merge, heldMerge.actions[0]!],
  };
  const repliedTo: Card = { ...readyMerge, awaiting: "answer" };
  const note: Card = {
    ...heldMerge,
    author: "firstmate",
    meta: "firstmate",
    title: "The launch review is ready",
    body: "<p>The review stays beside Friday's launch.</p>",
    actions: [],
  };
  const putAside = (card: Card): Card => ({ ...card, minimized: true });
  const CARDS = { none: undefined, ready: readyMerge, held: heldMerge, replied: repliedTo, note };
  const STEPS = ["none", "blocked", "ready", "deferred"] as const;
  const tag = { kind: "tag", tag: "^v[0-9]" } as const;
  const stepOf = (state: (typeof STEPS)[number]): RequiredActionStatus | undefined =>
    state === "none"
      ? undefined
      : {
          cardId: "card-step",
          state,
          result: "Waiting on you",
          wayBack: state === "deferred" ? { kind: "none" } : tag,
        };

  // A bounded check: every case of the inputs the grouping and the row
  // reading take, with each kind of card of the task, put aside or not.
  it("lists a task under Waiting on you, and its row says so, exactly when it asks the captain now", () => {
    let cases = 0;
    for (const status of ["open", "active", "done", "dropped"] as const)
      for (const kind of ["work", "operation"] as const)
        for (const step of STEPS)
          for (const [cardKind, card] of Object.entries(CARDS))
            for (const aside of [false, true])
              for (const answer of [false, true])
                for (const preparing of [false, true])
                  for (const onRequest of [false, true])
                    for (const handed of [false, true])
                      for (const backlog of [false, true]) {
                        if (!card && aside) continue;
                        const shown = card && aside ? putAside(card) : card;
                        // The wire names the card a decision waits on, as an
                        // older home still names a held merge card.
                        const named = card && card.actions.length > 0 ? card.id : null;
                        const row = task({
                          status,
                          kind,
                          ...(status === "active" ? { activity: "idle" as const } : {}),
                          ...(stepOf(step) ? { requiredAction: stepOf(step) } : {}),
                          waitingCardId: named,
                          ...(answer ? { answerNoteId: "note-answer" } : {}),
                          ...(preparing ? { startAttempt: { phase: "preparing" } } : {}),
                          startPolicy: onRequest ? "on-request" : "when-ready",
                          ...(handed ? { firstmate: "handed" as const } : {}),
                          ...(backlog ? { backlogSince: 1 } : {}),
                        } as Partial<TaskView>);
                        const board = { seq: 1, at: 1, projects: [], tasks: [row], links: [] };
                        const presented = presentBoard(board, shown ? [shown] : []).tasks[0]!;
                        const live = status === "open" || status === "active";
                        const choiceNow = cardKind === "ready";
                        const asideAsks =
                          aside &&
                          cardKind !== "held" &&
                          !(status === "active" && cardKind === "replied");
                        const stepAsks = step === "ready" || step === "deferred";
                        const asks = answer || asideAsks || (live && (choiceNow || stepAsks));
                        const group = nowGroupOf(presented);
                        const mark = taskStatusOf(presented).mark;
                        const label = `${status} ${kind} step ${step} card ${cardKind}${aside ? " aside" : ""}${answer ? " answer" : ""}${preparing ? " preparing" : ""}${onRequest ? " on-request" : ""}${handed ? " handed" : ""}${backlog ? " backlog" : ""}`;
                        expect(group === "waiting", label).toBe(asks);
                        expect(mark === "waiting", label).toBe(
                          live && (answer || choiceNow || stepAsks),
                        );
                        if (live && step === "blocked" && !asks) {
                          expect(group, label).toBe("queued");
                          expect(mark, label).toBe("queued");
                        }
                        cases += 1;
                      }
    expect(cases).toBe(4 * 2 * 4 * (1 + 4 * 2) * 2 * 2 * 2 * 2 * 2);
  });

  it("reads a step held on a tag as queued with what brings its card up", () => {
    const held = task({
      kind: "operation",
      title: "Set System resource scheduler on your two computers",
      requiredAction: stepOf("blocked"),
      blockedBy: ["INF-16396"],
    });
    expect(nowGroupOf(held)).toBe("queued");
    expect(taskStatusOf(held)).toMatchObject({
      mark: "queued",
      reason: "Its card comes up once a tag matching ^v[0-9] holds its work",
    });
    // The same step once its card is up, or put off with nothing set to bring it back.
    expect(nowGroupOf({ ...held, requiredAction: stepOf("ready") })).toBe("waiting");
    expect(taskStatusOf({ ...held, requiredAction: stepOf("deferred") })).toMatchObject({
      mark: "waiting",
      reason: "Put off · nothing is set to bring its card back",
    });
  });

  it("leaves a held merge card's task out of Waiting on you and its project's count, put aside or not", () => {
    const idle = task({
      id: "t1",
      projectId: "infinitary",
      status: "active",
      activity: "idle",
      title: "Keep kept jobs and task stops through a first mate's move",
      waitingCardId: heldMerge.id,
      waitingCardMerges: true,
    });
    const project = { id: "infinitary", name: "infinitary", counts: { waitingOnYou: 1 } };
    const board = { seq: 1, at: 1, projects: [project], tasks: [idle], links: [] } as never;
    for (const card of [heldMerge, putAside(heldMerge)]) {
      const presented = presentBoard(board, [card]);
      expect(presented.tasks[0]).toMatchObject({ waitingCardId: null });
      expect(presented.tasks[0]?.minimizedCardId).toBeUndefined();
      expect(nowGroupOf(presented.tasks[0]!)).toBe("working");
      expect(taskStatusOf(presented.tasks[0]!).mark).not.toBe("waiting");
      expect(presented.projects[0]?.counts.waitingOnYou).toBe(0);
    }
    // Once its crewmate shows the newer version, the Merge is back and the task waits on the captain.
    const current = presentBoard(board, [readyMerge]);
    expect(nowGroupOf(current.tasks[0]!)).toBe("waiting");
    expect(taskStatusOf(current.tasks[0]!)).toMatchObject({
      mark: "waiting",
      reason: "Waiting for your merge",
    });
    expect(current.projects[0]?.counts.waitingOnYou).toBe(1);
  });
});

describe("nowGroupsOf", () => {
  it("keeps a working child's whole tree under working, each task's own group unchanged", () => {
    const parent = task({ id: "p", status: "open" });
    const child = task({ id: "c", parentId: "p", status: "active", activity: "running" });
    const sibling = task({ id: "s", parentId: "p", status: "open" });
    const waits = task({ id: "w", parentId: "p", status: "open", waitingCardId: "ready" });
    const board = { tasks: [parent, child, sibling, waits] };
    expect([...nowGroupsOf(board).values()]).toEqual(["working", "working", "working", "waiting"]);
    expect(board.tasks.map(nowGroupOf)).toEqual(["queued", "working", "queued", "waiting"]);
  });

  // The captain: "remove already-done tasks from the 'working' section in
  // tasks panel" - his Tasks panel listed finished reviews and a finished
  // plan with check marks under working parents.
  it("leaves finished work out of a working tree, under done", () => {
    const done = { status: "done", closedReason: "finished", closedAt: 5 } as const;
    const fix = task({ id: "fix", title: "Fix: browser command", status: "active" });
    const reviews = [1, 2].map((n) =>
      task({ id: `review-${n}`, parentId: "fix", title: "Review: Fix: browser command", ...done }),
    );
    const app = task({ id: "ios", title: "Infinitary iOS app", startPolicy: "on-request" });
    const plan = task({ id: "plan", parentId: "ios", title: "Plan: split the iOS app", ...done });
    const join = task({
      id: "join",
      parentId: "ios",
      title: "Your Mac lets a phone join",
      ...done,
    });
    const joinReview = task({ id: "join-review", parentId: "join", title: "Review", ...done });
    const store = task({ id: "store", parentId: "ios", title: "The phone app in the App Store" });
    const phone = task({
      id: "phone",
      parentId: "ios",
      title: "The phone app joins your Mac",
      status: "active",
      activity: "running",
    });
    const phoneReview = task({ id: "phone-review", parentId: "phone", title: "Review", ...done });
    const board = {
      tasks: [fix, ...reviews, app, plan, join, joinReview, store, phone, phoneReview],
    };
    expect(Object.fromEntries(nowGroupsOf(board))).toEqual({
      fix: "working",
      "review-1": "landed",
      "review-2": "landed",
      ios: "working",
      plan: "landed",
      join: "landed",
      "join-review": "landed",
      store: "working",
      phone: "working",
      "phone-review": "landed",
    });

    // Parts a merge kept open under a finished parent are not one working
    // tree through it: each keeps its own group.
    const merged = task({ id: "merged", title: "Ship the phone app", ...done });
    const kept = task({ id: "kept", parentId: "merged", title: "Add widgets" });
    const started = task({
      id: "started",
      parentId: "merged",
      title: "Add a share sheet",
      status: "active",
      activity: "running",
    });
    expect(Object.fromEntries(nowGroupsOf({ tasks: [merged, kept, started] }))).toEqual({
      merged: "landed",
      kept: "queued",
      started: "working",
    });
  });
});

describe("taskStatusWord", () => {
  it("delegates to the shared lifecycle reading", () => {
    expect(taskStatusWord(task({ status: "open", startPolicy: "on-request" }))).toBe("Backlog");
    expect(taskStatusWord(task({ status: "open", startPolicy: "when-ready" }))).toBe("Queued");
    expect(taskStatusWord(task({ status: "active", activity: "running" }))).toBe("Working");
    expect(taskStatusWord(task({ status: "done", closedReason: "answered" }))).toBe("Done");
    expect(taskStatusWord(task({ status: "dropped", closedReason: "failed" }))).toBe("Dropped");
  });
});
