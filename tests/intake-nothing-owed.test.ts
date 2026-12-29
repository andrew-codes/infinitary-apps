/**
 * The items a round owed nothing (docs/outside-intake.md, "Nothing owed"): in-flight.mjs reads each
 * round's line from the task record, and owed-items.mjs keeps those items off the list until
 * something changes on them.
 * The intent is INF-20677: an issue an open pull request says it closes, and an accepted pull
 * request that waits for its review, reach a new round only when something changed on them or on
 * the pull request that holds them. INF-20717 found 20 accepted pull requests read again with
 * nothing new, 18 of them for the third time that day. An item main's own move changed, and one
 * that still owes a reply, come back.
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { Quiet, RoundRow } from "../scripts/intake/in-flight.mjs";
import { inFlightFrom, roundsFrom } from "../scripts/intake/in-flight.mjs";
import type { SavedItem } from "../scripts/intake/owed-items.mjs";
import { owedItems, quietItems, reviewsOwed } from "../scripts/intake/owed-items.mjs";
import { type AppDatabase, openInMemoryDatabase } from "../src/core/storage/db";
import { TaskEventStore } from "../src/core/storage/taskEventStore";
import { seedTask } from "../src/core/tasks/seedTask";
import { TaskService } from "../src/core/tasks/taskService";

const MIN = 60_000;
/** When the list INF-20844 started, which led to the rounds the fixtures below are cut from. */
const LISTED = Date.parse("2026-12-28T05:28:33Z");
const iso = (time: number) => new Date(time).toISOString();

const READ_GOAL = (numbers: string) =>
  `Read items ${numbers} and return their digests alone, by docs/outside-intake.md, "The read".`;
const ROUND_GOAL = (read: string) =>
  `Run "The proposals" in docs/outside-intake.md by its method on the 20 digests of the read ${read}, and file what is owed. Saved rule: Rule text ea88a251e9b9`;

/** A list, its read of `numbers`, and the round that reported `line` on it, each a few minutes after the last. */
function reading(start: number, numbers: string, line: string | null): RoundRow[] {
  const read = `INF-${start}`;
  return [
    { step: "list", at: start, key: "INF-20844" },
    { step: "read", at: start + MIN, key: read, goal: READ_GOAL(numbers) },
    {
      step: "round",
      at: start + 2 * MIN,
      key: "INF-20893",
      goal: ROUND_GOAL(read),
      ...(line === null ? {} : { said_at: start + 4 * MIN, line }),
    },
  ];
}

describe("the record's read of what rounds owed nothing", () => {
  let db: AppDatabase;
  let tasks: TaskService;
  let events: TaskEventStore;
  let now: number;
  let made: number;

  beforeEach(() => {
    db = openInMemoryDatabase();
    now = LISTED;
    made = 0;
    tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => now, strict: true });
    events = new TaskEventStore(db);
  });

  const task = (
    title: string,
    goal: string,
    reports: string[] = [],
    reason?: string,
    status: "done" | "dropped" = "done",
  ) => {
    now += MIN;
    const { id } = seedTask(tasks, { id: `t-${++made}`, title, goal, status: "running" });
    for (const text of reports) {
      now += MIN;
      events.insert({ taskId: id, at: now, kind: "report", actor: "crewmate", text });
    }
    now += MIN;
    if (reason) tasks.close(id, { status, reason: reason as never, actor: "firstmate" });
    return id;
  };
  /** The rows the printed command's query answers, by the record's own views. */
  const rows = () => {
    const read = inFlightFrom({}, { rounds: true }).reads.at(-1)!;
    const query = read.command.match(/^infinitary-task-axi sql --query "([^"$`\\]+)"$/)?.[1];
    expect(query, "one query a shell passes on unchanged").toBeDefined();
    expect(query!.length).toBeLessThanOrEqual(4096);
    return db.prepare(query!).all() as RoundRow[];
  };

  it("finds the line in a finished round's newest report, with the list that led to it", () => {
    task("Outside intake list", 'Run "The list" by its method.', ["Listed 40."], "answered");
    const read = task("Outside intake read", READ_GOAL("2146, 2848"), ["Digests: 2"], "answered");
    const key = tasks.get(read)!.key;
    task(
      "Outside intake round",
      ROUND_GOAL(key),
      ["Nothing owed: #2848", "Outcome\nNothing owed: #2146 held by #2160\nRisk: low"],
      "answered",
    );
    expect(roundsFrom(rows()).quiet).toEqual([
      { number: 2146, holder: 2160, review: false, since: LISTED + MIN - MIN },
    ]);
  });

  it("counts no line of a round still open, nor one its newest report no longer holds", () => {
    task("Outside intake list", 'Run "The list" by its method.', [], "answered");
    task("Outside intake round", ROUND_GOAL("INF-1"), ["Nothing owed: #2848"]);
    task(
      "Outside intake round",
      ROUND_GOAL("INF-1"),
      ["Nothing owed: #2874", "Correction: #2874 owes a reply."],
      "answered",
    );
    expect(roundsFrom(rows()).quiet).toEqual([]);
  });

  it("ends a line once a step on the item finished, and not for one that merged or was dropped", () => {
    const line = "Nothing owed: #2146 held by #2160, #2231 held by #2232, #2402 held by #2403";
    task("Outside intake list", 'Run "The list" by its method.', [], "answered");
    task("Outside intake round", ROUND_GOAL("INF-1"), [line], "answered");
    task("Reproduce a stuck clone", "Outside request (#2146): reproduce it.", ["yes"], "answered");
    task("Fix a stuck clone", "Outside request (#2231): fix it.", ["done"], "merged");
    task("Plan a menu", "Outside request (#2402): plan it.", [], "cancelled", "dropped");
    expect(roundsFrom(rows()).quiet.map((item) => item.number)).toEqual([2231, 2402]);
  });

  it("knows which reviews are open and when the others ended", () => {
    const goal = 'Review it by docs/outside-intake.md, "The review".';
    task("Review outside pull request #2943", goal);
    task("Review outside pull request #2160", goal, ["Not now."], "answered");
    expect(roundsFrom(rows()).reviews).toEqual({ live: [2943], ended: { 2160: now } });
  });
});

describe("a round's line", () => {
  const quietOf = (line: string) =>
    roundsFrom(reading(LISTED, "2146, 2848, 2944", line)).quiet.map(
      ({ since: _since, ...item }) => item,
    );

  it("names an issue with what holds it, a pull request that waits for its review, and one that waits on its author", () => {
    expect(quietOf("Nothing owed: #2146 held by #2160, #2848 waits for review, #2944.")).toEqual([
      { number: 2146, holder: 2160, review: false },
      { number: 2848, holder: null, review: true },
      { number: 2944, holder: null, review: false },
    ]);
  });

  it("counts no entry in other words, so its item is listed", () => {
    expect(
      quietOf("Nothing owed: 2146, #2848 awaits review, #2944 (draft), #2850 held by INF-20160"),
    ).toEqual([]);
  });

  it("asks for the record's rounds with a file for their rows, and lists on when the record refused", () => {
    const [read] = inFlightFrom({ "tasks-items-1": { matching: 0 } }, { rounds: true }).reads;
    expect(read).toMatchObject({ file: "tasks-rounds-1", rows: "rounds-1.jsonl" });
    const refused = { "tasks-items-1": { matching: 0 }, "tasks-rounds-1": { rows: null } };
    expect(inFlightFrom(refused, { rounds: true })).toMatchObject({
      quiet: [],
      roundsUnread: true,
      reads: [],
    });
    expect(inFlightFrom({ "tasks-items-1": { matching: 0 } }).reads).toEqual([]);
  });
});

/** An open outside item with a crew reply behind it, as the list's saved pages hold it. */
const saved = (number: number, updated: number, pull: boolean, labels: string[]): SavedItem => ({
  number,
  created_at: "2026-12-20T08:00:00Z",
  updated_at: iso(updated),
  comments: 2,
  user: { login: `reporter-${number}`, type: "User" },
  author_association: "NONE",
  labels: labels.map((name) => ({ name })),
  ...(pull ? { pull_request: { url: `https://api.github.com/pulls/${number}` } } : {}),
});

describe("the pull requests the list asks a review for itself", () => {
  const waits = [2848, 2874, 2881].map((number) => ({ number, review: true }));
  const NOON = Date.parse("2026-12-28T20:00:00Z");

  it("names none whose review is open, or ended since this Pacific day began", () => {
    const reviews = {
      live: [2848],
      ended: { 2874: Date.parse("2026-12-28T08:30:00Z"), 2881: Date.parse("2026-12-28T07:30:00Z") },
    };
    expect(reviewsOwed(waits, reviews, { now: NOON, firstToday: false })).toEqual([2881]);
    expect(reviewsOwed(waits, reviews, { now: NOON, firstToday: true })).toEqual([2874, 2881]);
  });

  it("names none that waits on its author", () => {
    const drafts = [{ number: 2944, review: false }];
    expect(reviewsOwed(drafts, { live: [], ended: {} }, { now: NOON, firstToday: true })).toEqual(
      [],
    );
  });
});

describe("what keeps an item a round owed nothing off the list", () => {
  const quiet: Quiet[] = [{ number: 2848, holder: null, review: true, since: LISTED }];
  const pulls = [{ number: 2848, head: { sha: "a".repeat(40) } }];
  const still = (extra: Partial<Parameters<typeof quietItems>[0]>) =>
    quietItems({
      open: [saved(2848, LISTED - 60 * MIN, true, ["accepted"])],
      pulls,
      quiet,
      ...extra,
    }).map((item) => item.number);

  it("ends with its accepted label, its version or a lab's result on it", () => {
    expect(still({})).toEqual([2848]);
    expect(still({ open: [saved(2848, LISTED - 60 * MIN, true, [])] })).toEqual([]);
    expect(still({ pulls: [] })).toEqual([]);
    expect(still({ news: [{ number: 2848, at: iso(LISTED) }] })).toEqual([]);
  });

  it("counts a change from the list its read came from, even when another list began before its round", () => {
    const record = reading(LISTED, "2848", "Nothing owed: #2848");
    record.push({ step: "list", at: LISTED + 1.5 * MIN, key: "INF-20900" });
    const after = [saved(2848, LISTED + MIN / 6, true, ["accepted"])];
    expect(still({ quiet: roundsFrom(record).quiet, open: after })).toEqual([]);
  });

  it("outlasts a later round whose brief holds its number only as a task key's digits", () => {
    const record: RoundRow[] = [
      ...reading(LISTED, "2848", "Nothing owed: #2848"),
      { step: "round", at: LISTED + 60 * MIN, key: "INF-20901", goal: ROUND_GOAL("INF-2848") },
    ];
    expect(still({ quiet: roundsFrom(record).quiet })).toEqual([2848]);
  });

  it("takes a change GitHub dates up to a minute before the list began as one since, since two clocks differ", () => {
    const [entry] = roundsFrom(reading(LISTED, "2848", "Nothing owed: #2848")).quiet;
    const at = (updated: number) =>
      still({ quiet: [entry!], open: [saved(2848, updated, true, ["accepted"])] });
    expect(at(LISTED - 60_000)).toEqual([]);
    expect(at(LISTED - 61_000)).toEqual([2848]);
  });
});

describe("bounded check: an item a round owed nothing comes back when, and only when, something changed", () => {
  // Rule, from the task's words and docs/outside-intake.md, "Nothing owed": after a round named an
  // item, the next list holds it exactly when the pull request that holds it is closed, or when,
  // since that round's list began, the item or that pull request changed on GitHub, a step on the
  // item finished, main came to conflict with it and still does, or a later round read it and did
  // not name it.
  // Every order of up to four of these events after the first round is run on the real code, with
  // the answer worked out below from the events alone.
  const EVENTS = [
    "named again",
    "read, still owed",
    "listed, never read",
    "named, changed meanwhile",
    "item changed",
    "holder changed",
    "holder closed",
    "step finished",
    "main conflicts",
    "main conflicts no more",
  ] as const;
  type Event = (typeof EVENTS)[number];
  const MOST = 4;

  function run(order: Event[], issue: boolean) {
    const item = issue ? 2146 : 2848;
    const holder = issue ? 2160 : item;
    const line = `Nothing owed: #${item}${issue ? ` held by #${holder}` : " waits for review"}`;
    const touched = new Map([
      [item, LISTED - 60 * MIN],
      [holder, LISTED - 60 * MIN],
    ]);
    const record: RoundRow[] = [];
    let holderOpen = true;
    let conflictFrom: number | null = null;
    // What the rule says, kept apart from what the code reads.
    let named = false;
    let changed = false;
    let clashed = false;

    const listed = () => {
      const open = [
        saved(item, touched.get(item)!, !issue, [issue ? "needs maintainer" : "accepted"]),
        ...(issue && holderOpen ? [saved(holder, touched.get(holder)!, true, [])] : []),
      ];
      const pulls = holderOpen ? [{ number: holder, head: { sha: "b".repeat(40) } }] : [];
      const resting = quietItems({ open, pulls, quiet: roundsFrom(record).quiet });
      const still = resting.filter(({ since }) => conflictFrom === null || conflictFrom < since);
      const result = owedItems({
        since: iso(LISTED),
        open,
        pulls,
        quiet: still.map(({ number }) => number),
        local: { now: LISTED, sends: true, waiting: [] },
      });
      return result.batches.flat().includes(item);
    };
    const owed = () => !named || changed || !holderOpen || (clashed && conflictFrom !== null);

    let time = LISTED;
    const step = (event: Event) => {
      time += 60 * MIN;
      const goes = listed();
      const change = (number: number, at: number) => {
        touched.set(number, at);
        changed = true;
      };
      const read = (said: string | null) => {
        record.push(...reading(time, String(item), said));
        named = said !== null;
        changed = false;
        clashed = false;
      };
      if (event === "named again" && goes) read(line);
      else if (event === "read, still owed" && goes) read(null);
      else if (event === "named, changed meanwhile" && goes) {
        read(line);
        change(holder, time + 3 * MIN);
      } else if (event === "listed, never read" || !goes)
        record.push({ step: "list", at: time, key: "INF-1" });
      if (event === "item changed") change(item, time);
      if (event === "holder changed") change(holder, time);
      if (event === "holder closed" && issue) holderOpen = false;
      if (event === "step finished") {
        record.push({ step: "finished", at: time, key: "INF-2", number: item });
        changed = true;
      }
      if (event === "main conflicts" && conflictFrom === null) {
        conflictFrom = time;
        clashed = true;
      }
      if (event === "main conflicts no more") conflictFrom = null;
    };

    expect(listed(), "before any round").toBe(true);
    step("named again");
    for (const event of order) {
      step(event);
      expect(
        listed(),
        `${issue ? "issue" : "pull request"}: ${order.join(" > ")}, at ${event}`,
      ).toBe(owed());
    }
    return owed();
  }

  it(`holds for every order of up to ${MOST} events, on an issue and on a pull request`, () => {
    let orders = 0;
    const ended = { back: 0, off: 0 };
    for (const issue of [true, false])
      for (let length = 1; length <= MOST; length++)
        for (let code = 0; code < EVENTS.length ** length; code++) {
          const order = Array.from(
            { length },
            (_, i) => EVENTS[Math.floor(code / EVENTS.length ** i) % EVENTS.length]!,
          );
          ended[run(order, issue) ? "back" : "off"]++;
          orders++;
        }
    expect(orders).toBe(2 * (10 + 100 + 1_000 + 10_000));
    expect(Math.min(ended.back, ended.off)).toBeGreaterThan(1_000);
  });
});
