// The task record's attention sentence and closed line (INF-2261: "A
// failure, an interruption, a hold or a wait keeps its sentence at the top of
// the body, above the goal"). These moved from the record's frame to the
// window with the Info tab; each case is the frame test it was ported from.
import { describe, expect, it } from "vitest";
import { inLanguage } from "./i18n/current";
import * as m from "./i18n/messages.generated";
import type { Said } from "./i18n/said";
import {
  partsDoTheWork,
  partsStatusOf,
  partWordOf,
  recordAttentionOf,
  recordClosedLineOf,
} from "./recordAttention";
import { waitChainWords } from "./taskPresentation";
import type { TaskDetail } from "./tasks";

const now = new Date("2026-09-16T14:30:00Z").getTime();

function task(patch: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "test",
    key: "DEMO-42",
    projectId: "demo",
    parentId: null,
    kind: "work",
    title: "Fix search",
    goal: "Find tasks by key.",
    priority: 2,
    status: "active",
    activity: "running",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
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
    createdAt: now - 600_000,
    updatedAt: now,
    startedAt: now - 300_000,
    closedAt: null,
    intent: null,
    rigor: null,
    deliverable: null,
    basis: null,
    skippedPlanBecause: null,
    brief: "",
    outcome: null,
    modelLabel: null,
    cards: [],
    events: [],
    plan: null,
    activityLog: [],
    closing: null,
    problem: null,
    asks: [],
    ...patch,
  } as TaskDetail;
}

const say = (detail: TaskDetail) => recordAttentionOf(detail, now);

describe("the record's attention sentence", () => {
  it("says nothing when nothing needs saying, and a blocker when one is live", () => {
    expect(say(task({ outcomeSummary: "Fixed." }))).toBeNull();
    expect(say(task({ blockedBy: ["DEMO-38"] }))).toEqual({
      title: "Waiting on DEMO-38",
      guidance: "This task is blocked by other work.",
      urgent: true,
      danger: false,
    });
  });

  it("paints an interruption as danger in plain words, and leaves a waiting decision to the bar", () => {
    expect(say(task({ blockedBy: ["DEMO-38"], waitingCardId: "card" }))?.title).toBe(
      "Waiting on DEMO-38",
    );
    expect(
      say(
        task({
          activity: "interrupted",
          problem: "The connection dropped - try again.",
        }),
      ),
    ).toEqual({
      title: "Work was interrupted",
      guidance: "The connection dropped - try again.",
      urgent: true,
      danger: true,
    });
    expect(
      say(
        task({
          waitingCardId: "card",
          flags: { blocked: false, held: true, needsYou: true, ready: false },
        }),
      ),
    ).toBeNull();
  });

  // INF-9988 part 6: a lane the app stopped under twice reads that it stopped
  // unexpectedly twice during its turn, never a bare interruption.
  it("says the app stopped twice under a held turn, though that stop left it interrupted", () => {
    expect(
      say(
        task({
          activity: "interrupted",
          workPosture: { state: "idle", reason: "inactive", crashHeld: true },
        }),
      ),
    ).toEqual({
      title: "The app stopped unexpectedly twice during its turn",
      guidance:
        "Its turn may be what brought the app down, so the app stopped running it and keeps its message. Your first mate is choosing whether to steer it, restart it in a new conversation or move it to another model.",
      urgent: true,
      danger: false,
    });
  });

  it("says what was dropped and whom to ask when a blocked task has no live blocker", () => {
    expect(
      say(
        task({
          status: "open",
          activity: null,
          flags: { blocked: true, held: false, needsYou: true, ready: false },
        }),
      ),
    ).toEqual({
      title: "A task it waits on was dropped",
      guidance: "Ask your first mate about its dependencies before starting.",
      urgent: false,
      danger: false,
    });
  });

  it("leaves an open task's next step to its status reason, and says a parent's parts do the work", () => {
    expect(
      say(
        task({
          activity: "idle",
          delivery: {
            mode: "direct-pr",
            prNumber: 57,
            changeLabel: "#57",
            ci: "pending",
          },
        }),
      ),
    ).toBeNull();
    expect(say(task({ status: "open", activity: null, startPolicy: "on-request" }))).toBeNull();
    const parent = {
      status: "open",
      activity: null,
      startPolicy: "on-request",
    } as const;
    expect(say(task({ ...parent, children: { total: 5, closed: 3 } }))).toMatchObject({
      title: "Its 5 parts do the work",
      guidance: "3 closed, 2 still open.",
    });
    expect(say(task({ ...parent, children: { total: 1, closed: 0 } }))).toMatchObject({
      title: "Its 1 part does the work",
      guidance: "0 closed, 1 still open.",
    });
    expect(
      say(
        task({
          ...parent,
          blockedBy: ["DEMO-38"],
          children: { total: 5, closed: 3 },
        }),
      )?.title,
    ).toBe("Waiting on DEMO-38");
  });

  // INF-6805: "there's no way to see children parts, and \"waiting for start\" is also misleading" -
  // a parent with open parts says what its parts wait on, never a Start of its own.
  it("says what a parent's open parts wait on, with the most pressing first", () => {
    const parent = {
      status: "open",
      activity: null,
      startPolicy: "on-request",
    } as const;
    const closed = task({
      key: "DEMO-43",
      status: "done",
      activity: null,
      closedReason: "merged",
    });
    const backlog = task({ key: "DEMO-44", ...parent });
    const working = task({ key: "DEMO-45" });
    const waiting = task({
      key: "DEMO-46",
      activity: "idle",
      waitingCardId: "card",
    });
    const of = (...parts: TaskDetail[]) =>
      say(
        task({
          ...parent,
          children: { total: parts.length, closed: 1 },
          parts,
        }),
      );
    expect(of(closed, backlog)).toEqual({
      title: "Its last part waits for your Start",
      guidance: "DEMO-44 is in your backlog. This task closes by itself once its parts close.",
      urgent: false,
      danger: false,
    });
    expect(of(closed, working)).toMatchObject({
      title: "Waiting for its last part",
      guidance: "DEMO-45 is working. This task closes by itself once its parts close.",
    });
    expect(of(closed, waiting)).toMatchObject({
      title: "Its last part is waiting on you",
      guidance: "DEMO-46 has a card for you. This task closes by itself once its parts close.",
    });
    expect(of(closed, backlog, working, waiting)).toMatchObject({
      title: "Waiting for 3 of its 4 parts",
      guidance:
        "1 waiting on you, 1 working and 1 in your backlog. This task closes by itself once its parts close.",
    });
    expect(
      say(
        task({
          ...parent,
          blockedBy: ["DEMO-38"],
          children: { total: 2, closed: 1 },
          parts: [closed, backlog],
        }),
      )?.title,
    ).toBe("Waiting on DEMO-38");
    // Only a parent that never runs itself closes by itself: a program runs its
    // script while open, and a when-ready parent starts by itself when nothing
    // holds it.
    const parts = { children: { total: 2, closed: 1 }, parts: [closed, backlog] };
    for (const runs of [
      { ...parent, program: true as const },
      { ...parent, startPolicy: "when-ready" as const },
    ])
      expect(say(task({ ...runs, ...parts }))?.title).toBe("Its 2 parts do the work");
  });

  // INF-13436's review, the captain's answer "Count the work under finished parts in the sentence
  // too": the sentence names the work the status word reads, a build under an answered plan included.
  it("counts the open work under a parent's finished parts beside its open parts", () => {
    const parent = { status: "open", activity: null, startPolicy: "on-request" } as const;
    const plan = task({ key: "DEMO-43", status: "done", activity: null, closedReason: "answered" });
    const backlog = task({ key: "DEMO-44", ...parent });
    const build = task({ key: "DEMO-47" });
    const review = task({ key: "DEMO-48", activity: "idle", waitingCardId: "card" });
    const queued = task({ key: "DEMO-49", status: "open", activity: null });
    const of = (parts: TaskDetail[], partsUnderFinished: TaskDetail[]) =>
      say(
        task({
          ...parent,
          children: { total: parts.length, closed: 1 },
          parts,
          partsUnderFinished,
        }),
      );
    expect(of([plan, backlog], [build, review, queued])).toMatchObject({
      title: "Waiting for 1 of its 2 parts",
      guidance:
        "1 in your backlog. Under its finished parts: 1 waiting on you, 1 working and 1 queued. This task closes by itself once its parts close.",
    });
    expect(of([plan], [build])).toMatchObject({
      title: "Waiting for the work under its finished parts",
      guidance: "Under its finished parts: 1 working.",
    });
    // An older home sends no work under finished parts: the open part alone speaks, as before.
    expect(of([plan, backlog], [])?.title).toBe("Its last part waits for your Start");
  });

  // INF-6805's plan, piece 2: "The order is Waiting on you, Interrupted, Working, Starting, Idle,
  // Queued, Backlog", for a parent that never runs.
  it("gives a parent that never runs its open parts' most pressing status", () => {
    const parent = task({
      status: "open",
      activity: null,
      startPolicy: "on-request",
      children: { total: 3, closed: 1 },
    });
    const backlog = task({ status: "open", activity: null, startPolicy: "on-request" });
    const idle = task({ activity: "idle", workPosture: { state: "idle", reason: "inactive" } });
    const working = task();
    const interrupted = task({ activity: "interrupted" });
    const waiting = task({ activity: "idle", waitingCardId: "card" });
    const closed = task({ status: "done", activity: null, closedReason: "merged" });
    const of = (...parts: TaskDetail[]) => partsStatusOf(parent, parts);
    expect(of(backlog, idle)).toBe("idle");
    expect(of(backlog, idle, working)).toBe("working");
    expect(of(working, interrupted)).toBe("interrupted");
    expect(of(interrupted, waiting, backlog)).toBe("waiting");
    expect(of(closed, backlog)).toBe("backlog");
    expect(of(closed)).toBeUndefined();
    // A blocked parent, a program and a when-ready parent keep their own word.
    for (const own of [
      { ...parent, blockedBy: ["DEMO-38"] },
      { ...parent, program: true as const },
      { ...parent, startPolicy: "when-ready" as const },
    ])
      expect(partsStatusOf(own, [waiting])).toBeUndefined();
  });

  // INF-6805 plan, run_facts "hidden": a parent that never runs itself leaves
  // out Now, Delivery, Runs on and Use; one that runs keeps them.
  it("counts only an unstarted on-request parent as one that never runs itself", () => {
    const parent = {
      status: "open",
      activity: null,
      startPolicy: "on-request",
      children: { total: 2, closed: 1 },
    } as const;
    expect(partsDoTheWork(task(parent))).toBe(true);
    expect(partsDoTheWork(task({ ...parent, program: true }))).toBe(false);
    expect(partsDoTheWork(task({ ...parent, startPolicy: "when-ready" }))).toBe(false);
    expect(partsDoTheWork(task({ ...parent, status: "active", activity: "running" }))).toBe(false);
    expect(partsDoTheWork(task({ ...parent, children: { total: 0, closed: 0 } }))).toBe(false);
  });

  it("does not equate needsYou with a decision, and keeps the reported blocker in view", () => {
    expect(
      say(
        task({
          flags: { blocked: false, held: true, needsYou: true, ready: false },
        }),
      )?.title,
    ).toBe("Work is paused");
    expect(
      say(
        task({
          activity: "idle",
          captainWait: true,
          outcomeSummary: "The session cannot open a pull request: a required tool is missing.",
          flags: { blocked: false, held: false, needsYou: true, ready: false },
        }),
      ),
    ).toMatchObject({
      title: "Work is paused",
      guidance: "The session cannot open a pull request: a required tool is missing.",
    });
  });

  it("does not ask the captain while checks continue, and never fabricates a missing reason", () => {
    expect(
      say(
        task({
          activity: "idle",
          captainWait: true,
          workPosture: { state: "active", reason: "checks" },
          flags: { blocked: false, held: true, needsYou: true, ready: false },
          outcomeSummary: "An older blocker.",
        }),
      ),
    ).toBeNull();
    expect(say(task({ activity: "idle", captainWait: true, outcomeSummary: null }))?.guidance).toBe(
      "No reason has been reported yet.",
    );
    expect(
      say(
        task({
          activity: "idle",
          waitingCardId: "choice",
          outcomeSummary: "An older blocker.",
        }),
      ),
    ).toBeNull();
  });

  it("names a failed task's problem", () => {
    expect(
      say(
        task({
          status: "dropped",
          activity: null,
          closedReason: "failed",
          problem: "The provider did not accept your sign-in - sign in again.",
        }),
      ),
    ).toMatchObject({
      title: "Task failed",
      guidance: "The provider did not accept your sign-in - sign in again.",
      danger: true,
    });
  });

  it("keeps all standing non-check waits and preserves failure guidance", () => {
    const waits: NonNullable<TaskDetail["waits"]> = [
      {
        id: "dependency:web",
        kind: "dependency",
        label: "WEB-41",
        taskKeys: ["WEB-41"],
        since: now - 60000,
      },
      {
        id: "start",
        kind: "start",
        label: "Scheduled start",
        next: { kind: "start", at: now - 30000 },
      },
      {
        id: "run:42:1",
        kind: "run",
        label: "Website checks",
        next: { kind: "next-read", at: now + 60000 },
      },
    ];
    const failed = say(
      task({
        activity: "interrupted",
        problem: "The computer disconnected.",
        blockedBy: ["WEB-41"],
        waits,
      }),
    );
    expect(failed?.title).toBe("Work was interrupted");
    expect(failed?.guidance).toMatch(/^The computer disconnected\./);
    expect(failed?.guidance).toContain("Waiting on WEB-41 · wait recorded");
    expect(failed?.guidance).toContain("start time was due");
    expect(failed?.guidance).not.toContain("Website checks");
    const waiting = say(task({ blockedBy: ["WEB-41"], waits }));
    expect(waiting?.title).toContain("Waiting on WEB-41 · wait recorded");
    expect(waiting?.title).toContain("start time was due");
  });

  // INF-13309's finding 3: the bar's Could not start notice says a failed start's reason, and that it
  // starts again by itself, so the attention sentence says neither its wait line nor Waiting for Start.
  it("leaves a failed start's wait line and Waiting for Start to the bar's notice", () => {
    const queueWait = {
      line: "Could not start. No crewmate could start · since Sep 16, 7:00 AM",
      since: now - 60_000,
    };
    const waits: NonNullable<TaskDetail["waits"]> = [
      { id: "backlog", kind: "backlog", label: "Waiting for Start", since: now - 60_000 },
    ];
    expect(
      say(
        task({
          status: "open",
          startPolicy: "on-request",
          startNotice: { reason: "No crewmate could start", retries: true },
          queueWait,
          waits,
        }),
      ),
    ).toBeNull();
    expect(say(task({ status: "open", startPolicy: "on-request", queueWait }))?.title).toBe(
      queueWait.line,
    );
    expect(say(task({ status: "open", startPolicy: "on-request", waits }))?.title).toContain(
      "Waiting for Start",
    );
  });

  // INF-18136: the sentence read Task failed and Waiting for Start in English in every window.
  it("words its titles, guidance and wait times in the window's language", () => {
    const read = () => [
      say(task({ status: "dropped", closedReason: "failed" })),
      say(task({ blockedBy: ["DEMO-38"] })),
      say(task({ status: "open", flags: { ...task().flags, blocked: true } })),
      say(task({ activity: "idle", flags: { ...task().flags, needsYou: true } })),
      say(task({ status: "open", children: { total: 3, closed: 1 } })),
      say(
        task({
          status: "open",
          startPolicy: "on-request",
          waits: [{ id: "backlog", kind: "backlog", label: m.taskWaitBacklog() }],
        }),
      ),
      say(
        task({
          status: "open",
          waits: [
            {
              id: "start",
              kind: "start",
              label: m.taskWaitScheduledStart(),
              next: { kind: "start", at: now - 60_000 },
            },
          ],
        }),
      ),
    ];
    const titles = (language: string) =>
      inLanguage(language, read).map((said) => [said?.title, said?.guidance]);
    const de = titles("de");
    expect(de.slice(0, 6)).toEqual([
      ["Aufgabe fehlgeschlagen", "Frag deinen ersten Offizier, wie es weitergehen soll."],
      ["Wartet auf DEMO-38", "Diese Aufgabe wird von anderer Arbeit blockiert."],
      [
        "Eine Aufgabe, auf die sie wartet, wurde aufgegeben",
        "Frag deinen ersten Offizier vor dem Start nach ihren Abhängigkeiten.",
      ],
      ["Die Arbeit ist pausiert", "Es wurde noch kein Grund gemeldet."],
      ["Ihre 3 Teile erledigen die Arbeit", "1 geschlossen, 2 noch offen."],
      ["Wartet auf Starten", ""],
    ]);
    expect(de[6]?.[0]).toMatch(/^Geplanter Start · Startzeit war fällig /);
    expect(de[6]?.[1]).toBe(
      "Die festgehaltene Startzeit verspricht nicht, dass die Arbeit wieder aufgenommen wurde.",
    );
    const ja = titles("ja");
    expect(ja[0]?.[0]).toBe("タスクが失敗しました");
    expect(ja[5]).toEqual(["開始待ち", ""]);
    expect(ja[6]?.[0]).toMatch(/^開始予定 · 開始は .+ の予定でした$/);
    expect(titles("ar")[5]).toEqual(["بانتظار «بدء»", ""]);
    expect(titles("en").slice(0, 6)).toEqual([
      ["Task failed", "Ask your first mate how to continue."],
      ["Waiting on DEMO-38", "This task is blocked by other work."],
      [
        "A task it waits on was dropped",
        "Ask your first mate about its dependencies before starting.",
      ],
      ["Work is paused", "No reason has been reported yet."],
      ["Its 3 parts do the work", "1 closed, 2 still open."],
      ["Waiting for Start", ""],
    ]);
  });

  // INF-5578 finding 4: the tile named where a line of waits stops while the
  // record named only the task waited on; the record says the same as the tile.

  it("names where a lone task wait's line stops, keeping when the wait was recorded", () => {
    const waits: NonNullable<TaskDetail["waits"]> = [
      {
        id: "dependency:web",
        kind: "dependency",
        label: "WEB-41",
        since: now - 60000,
      },
    ];
    for (const waitChain of [
      { on: "WEB-41", end: "WEB-40", update: true as const },
      { on: "WEB-41", until: now + 3_600_000 },
    ]) {
      const title = say(task({ activity: "idle", blockedBy: ["WEB-41"], waits, waitChain }))?.title;
      expect(title?.startsWith(`${waitChainWords(waitChain, now)} · wait recorded `)).toBe(true);
      expect(title).not.toContain("time unknown");
    }
    // A line that stops at the task waited on, with no hold, keeps the wait's own words.
    const plain = say(
      task({
        activity: "idle",
        blockedBy: ["WEB-41"],
        waits,
        waitChain: { on: "WEB-41" },
      }),
    );
    expect(plain?.title).toMatch(/^Waiting on WEB-41 · wait recorded/);
  });
});

describe("a closed task's line", () => {
  const at = now - 46 * 60_000;
  const closed = (patch: Partial<TaskDetail>) => task({ status: "done", closedAt: at, ...patch });
  const merged = closed({
    closedReason: "merged",
    closing: { at, note: null },
    delivery: {
      mode: "direct-pr",
      prUrl: "https://github.com/demo/repo/pull/57",
      prNumber: 57,
      changeLabel: "#57",
      ci: "green",
      ciAt: now - 50 * 60_000,
    },
  });
  const pullRequest = (words: string) => ({
    change: { words, url: "https://github.com/demo/repo/pull/57" },
  });

  it("is absent while the task is open", () => {
    expect(recordClosedLineOf(task())).toBeNull();
  });

  it("closes a merge on one line, naming the change and its checks once", () => {
    expect(recordClosedLineOf(merged)).toEqual([
      { text: "Merged " },
      { at },
      { text: " as " },
      pullRequest("pull request #57"),
      { text: ". The checks passed." },
    ]);
  });

  // INF-3169's plan, piece 3: a close as done on the captain's word says so
  // once, in its lead; the saved note keeps the host's own words for readers
  // that do not read onWord (the phone's closed line).
  it("says a close on the captain's word in its lead, once", () => {
    const onWord = (note: string) =>
      recordClosedLineOf(closed({ closedReason: "finished", closing: { at, note, onWord: true } }));
    expect(onWord("finished on the captain's word")).toEqual([
      { text: "Finished on your word " },
      { at },
      { text: "." },
    ]);
    expect(onWord("The meter reads on time.")?.at(-1)).toEqual({
      text: ": The meter reads on time.",
    });
  });

  it("reads a dropped task by its recorded note, not as a missing report", () => {
    expect(
      recordClosedLineOf(
        closed({
          status: "dropped",
          closedReason: "cancelled",
          closing: { at, note: "Duplicate of FI3-125." },
        }),
      ),
    ).toEqual([{ text: "Dropped " }, { at }, { text: ": Duplicate of FI3-125." }]);
  });

  // INF-17311's goal: "In every language, a closed task record's line saying
  // how it closed ... read in the window's language." A person's and the
  // crew's own words, and a note saved without its fact, stay as written.
  describe("in the window's language", () => {
    const line = (language: string, detail: TaskDetail) =>
      inLanguage(language, () => recordClosedLineOf(detail));

    it("words a merge, its change and its checks where that language puts them", () => {
      expect(line("de", merged)).toEqual([
        { text: "Zusammengeführt " },
        { at },
        { text: " als " },
        pullRequest("Pull Request #57"),
        { text: ". Die Überprüfungen waren erfolgreich." },
      ]);
      expect(line("ja", merged)).toEqual([
        { at },
        { text: " " },
        pullRequest("プルリクエスト #57"),
        { text: " としてマージしました。チェックに合格しました。" },
      ]);
    });

    it("words a close on the captain's word, and whose words its note holds", () => {
      const onWord = closed({
        closedReason: "finished",
        closing: {
          at,
          onWord: true,
          note: "finished on the captain's word",
          noteSaid: { m: "recordClosedCrewFinishedOnWord" },
        },
      });
      expect(line("de", onWord)).toEqual([
        { text: "Abgeschlossen auf dein Wort hin (" },
        { at },
        { text: ")." },
      ]);
      expect(line("ja", onWord)).toEqual([
        { text: "あなたの言葉を受けて完了 " },
        { at },
        { text: "。" },
      ]);
    });

    it("words the app's own note from its fact, and leaves any other as written", () => {
      const answered = (note: string, noteSaid?: Said) =>
        line(
          "de",
          closed({
            closedReason: "answered",
            closing: { at, note, ...(noteSaid && { noteSaid }) },
          }),
        );
      const reported = "its crewmate reported the answer";
      expect(answered(reported, { m: "recordClosedNoteAnswerReported" })).toEqual([
        { text: "Beantwortet " },
        { at },
        { text: ": ihr Crewmitglied hat die Antwort berichtet" },
      ]);
      for (const asWritten of [answered(reported), answered(reported, { m: "noSuchMessage" })])
        expect(asWritten?.at(-1)).toEqual({ text: `: ${reported}` });
    });

    it("words work another task carries on", () => {
      const carried = closed({
        closedReason: "superseded",
        closing: {
          at,
          note: "Done through DEMO-51",
          noteSaid: { m: "recordClosedCarriedDone", a: { key: "DEMO-51" } },
        },
      });
      expect(line("en", carried)).toEqual([
        { text: "Done through DEMO-51, closed " },
        { at },
        { text: "." },
      ]);
      expect(line("de", carried)).toEqual([
        { text: "Erledigt durch DEMO-51, " },
        { at },
        { text: " geschlossen." },
      ]);
    });

    it("words how a parent's part closed", () => {
      const word = (closedReason: string) =>
        inLanguage("de", () => partWordOf(closed({ closedReason } as Partial<TaskDetail>)));
      expect(["merged", "answered", "cancelled", "superseded"].map(word)).toEqual([
        "Zusammengeführt",
        "Beantwortet",
        "Aufgegeben",
        "Ersetzt",
      ]);
    });
  });
});
