/**
 * The heartbeat (INF-6664 piece 2; docs/automation.md, "The heartbeat"), as
 * the captain chose its cadence on the plan: a beat only when one of the two
 * reasons holds - a standing row due its look, or the first mate's cache
 * about to end after a quiet spell on a seat whose cache lasts an hour.
 * The gaps come from the plan's measured record of the first mate: quiet
 * gaps of 44.5 minutes kept the cache, the one gap of 61.8 minutes lost it,
 * and a cold read took 23.4% of its input from the cache.
 */

import { join } from "node:path";
import type { BatchRecord } from "@shared/batches";
import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import type { DecisionRecord } from "@shared/provenance";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { RunbookRule } from "@shared/runbookRules";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { runbookRulesOf } from "../runbooks/runbookFiles";
import { CardStore } from "../storage/cardStore";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { FIRSTMATE_USAGE_TASK_ID, UsageStore } from "../storage/usageStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { AskEnding } from "./askEnding";
import { heartbeatBeat, heartbeatDue, heartbeatFacts } from "./heartbeat";
import { IdleLadder, type IdleLadderHost } from "./idleLadder";
import { broughtRuleRefusal } from "./runbookRuleKeeper";
import { Scheduler } from "./scheduler";

const MINUTE = 60_000;
/** The rule the Heartbeat runbook's folder brings, read as the app reads it. */
const RULE = ((): RunbookRule => {
  const [rule] = runbookRulesOf(join(process.cwd(), "resources/runbooks/heartbeat"), "UTC");
  if (!rule) throw new Error("The Heartbeat runbook brings no rule.");
  return rule;
})();
const HEARTBEAT_LINE = RULE.prompt;
/** Nov 24, 2026, 1:00 PM UTC. */
const T0 = Date.UTC(2026, 10, 24, 13, 0);

function turn(startedAt: number, endedAt: number, inboxIds: number[]): DecisionRecord {
  return {
    schema: 1,
    decision: `d-${startedAt}`,
    startedAt,
    endedAt,
    producer: {
      actor: "firstmate",
      role: "firstmate",
      model: null,
      accountId: null,
      thinkingLevel: null,
    },
    contract: { version: "1", promptSha: null, toolsSha: null },
    trigger: "wake",
    served: {
      sessionFile: null,
      prompt: {
        textSha256: "",
        entryId: null,
        parentEntryId: null,
        frame: null,
        segments: inboxIds.map((inboxId) => ({
          kind: "wake",
          origin: "scheduled",
          length: 1,
          inboxId,
        })),
        prefix: null,
      },
      steers: [],
    },
    disposition: {
      outcome: "clean",
      error: null,
      inbox: "acked",
      asks: [],
      toolCalls: [],
      cards: [],
      tasks: [],
      verdict: null,
      outcomeId: null,
      handoffInboxId: null,
    },
  };
}

type Cache = { read: number; write: number };
const WARM: Cache = { read: 157_398, write: 2_326 };
/** The plan's one cold read: 93,372 tokens written again, 23.4% of its input read from the cache. */
const COLD: Cache = { read: 28_500, write: 93_372 };

function fixture(seat: string = CLAUDE_PROVIDER_ID) {
  const db = freshDatabase();
  const clock = { now: T0 };
  const now = () => clock.now;
  const tasks = new TaskService({ db, strict: true, now });
  const inbox = new InboxStore(db, { now });
  const schedules = new ScheduleStore(db);
  const usage = new UsageStore(db);
  const cards = new CardStore(db);
  const ending = new AskEnding({
    tasks,
    openCards: () => cards.listOpen(),
    storedCard: (id) => cards.get(id),
    shownAt: (card) => card.createdAt,
    seenCards: (id) => cards.seenCards(id),
  });
  const notes: string[] = [];
  /** The projects the standing list reads batch lines from. */
  const projects: { id: string; name: string; batch?: BatchRecord }[] = [];
  /** Whether the Heartbeat runbook serves, as its switch says. */
  let on = false;
  const scheduler = new Scheduler({
    runbookRules: () =>
      on
        ? {
            serving: new Map([["heartbeat", { name: "Heartbeat", builtin: true }]]),
            rules: [{ id: HEARTBEAT_RULE_ID, runbook: "heartbeat", rule: RULE }],
          }
        : { serving: new Map(), rules: [] },
    store: schedules,
    notify: (wake, origin) => inbox.enqueue(FIRSTMATE_RECIPIENT, wake, undefined, origin),
    inbox,
    broadcastEvent: (event) => {
      if (event.type === "firstmate_note") notes.push(event.text);
    },
    now,
    heartbeat: (at, line) =>
      heartbeatBeat(
        {
          schedules,
          ending,
          usage,
          tasks,
          inbox,
          waits: new IdleLadder({
            tasks,
            openCards: () => cards.listOpen(),
            threadsAwaitingAuthor: () => [],
            runtime: () => undefined,
            servesTurn: () => false,
          } as unknown as IdleLadderHost),
          repos: { list: () => projects },
          capacity: { plans: () => [], computers: () => [] },
        },
        at,
        line,
      ),
  });
  /** A begun task whose crewmate's turn ended at `at`, with nothing since. */
  const standing = (id: string, at: number) => {
    const kept = clock.now;
    clock.now = at;
    const task = seedTask(tasks, { id, title: `Task ${id}`, status: "idle", createdAt: at });
    clock.now = kept;
    return task;
  };
  /** The Heartbeat runbook's switch, which keeps the rules as a switch does. */
  const keep = (value: boolean) => {
    on = value;
    scheduler.keepRunbookRules();
  };
  /**
   * One first mate request ending now. Its default is the plan's median quiet
   * turn: 157,398 tokens read from the cache and 2,326 written.
   */
  const request = (cache: Cache = WARM) =>
    usage.record({
      taskId: FIRSTMATE_USAGE_TASK_ID,
      model: { provider: seat, id: "served-model" },
      usage: { input: 3, output: 56, cacheRead: cache.read, cacheWrite: cache.write },
      at: clock.now,
    });
  /** The heartbeat's prompts waiting in the first mate's inbox. */
  const beats = () =>
    inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "scheduled" && row.facts.rule?.id === HEARTBEAT_RULE_ID);
  /** The first mate handles every waiting beat in a turn of one request, a minute long. */
  const handle = (cache?: Cache) => {
    const ids = beats().map((row) => row.id);
    const started = clock.now;
    clock.now += MINUTE / 2;
    request(cache);
    clock.now += MINUTE / 2;
    inbox.ack(ids);
    scheduler.noteDecision(turn(started, clock.now, ids), "Found: nothing needed me.");
  };
  /** Tick once a minute until `until`, handling each beat as it comes; answers when each beat went out. */
  const run = (until: number, cache?: Cache, answer?: () => void) => {
    const fired: number[] = [];
    while (clock.now < until) {
      clock.now += MINUTE;
      scheduler.tick(clock.now);
      if (beats().length > 0) {
        fired.push(clock.now);
        answer?.();
        handle(cache);
      }
    }
    return fired;
  };
  /** The first mate lets a task's row wait, saying what else it weighed. */
  const letWait = (id: string) =>
    expect(
      inbox.looks.noteWait(id, {
        at: now(),
        weighed: "Start it now.",
        why: "Its base lands first.",
      }),
    ).toBe(true);
  return {
    keep,
    letWait,
    standing,
    db,
    clock,
    tasks,
    inbox,
    schedules,
    usage,
    scheduler,
    notes,
    projects,
    request,
    beats,
    run,
  };
}

describe("the heartbeat rule", () => {
  it("comes with the runbook's rule file as one captain-requested rule every 55 minutes, and goes with it", () => {
    const f = fixture();
    f.keep(true);
    f.keep(true);
    expect(f.scheduler.rules()).toEqual([
      {
        id: HEARTBEAT_RULE_ID,
        spec: { kind: "every", minutes: 55 },
        prompt: HEARTBEAT_LINE,
        nextFire: T0 + 55 * MINUTE,
        createdAt: T0,
        captainRequested: true,
        name: "Heartbeat",
        state: "enabled",
        revision: 1,
        runbook: { id: "heartbeat", key: "heartbeat" },
      },
    ]);
    f.keep(false);
    expect(f.scheduler.rules()).toEqual([]);
  });

  it("keeps a paused rule paused across starts, and keeps its runs once the runbook goes off", () => {
    const f = fixture();
    f.keep(true);
    f.request();
    expect(f.run(T0 + 60 * MINUTE)).toEqual([T0 + 55 * MINUTE]);
    f.scheduler.pause(HEARTBEAT_RULE_ID);
    f.keep(true);
    expect(f.scheduler.rule(HEARTBEAT_RULE_ID).state).toBe("paused");
    f.keep(false);
    f.keep(true);
    expect(f.scheduler.rule(HEARTBEAT_RULE_ID).state).toBe("enabled");
    expect(f.scheduler.history(HEARTBEAT_RULE_ID).map((run) => run.firedAt)).toEqual([
      T0 + 55 * MINUTE,
    ]);
  });

  it("refuses an edit or a delete, naming where it goes, and leaves the rule as it was", () => {
    const f = fixture();
    f.keep(true);
    const before = f.scheduler.rule(HEARTBEAT_RULE_ID);
    const refusal = broughtRuleRefusal("Heartbeat");
    expect(() => f.scheduler.update(HEARTBEAT_RULE_ID, { prompt: "Something else." })).toThrow(
      refusal,
    );
    expect(() => f.scheduler.update(HEARTBEAT_RULE_ID, {}, { enable: true })).toThrow(refusal);
    expect(() => f.scheduler.cancel(HEARTBEAT_RULE_ID)).toThrow(refusal);
    expect(refusal).toContain("the Heartbeat runbook");
    expect(refusal).toContain("Settings, Runbooks");
    expect(f.scheduler.rule(HEARTBEAT_RULE_ID)).toEqual(before);
  });

  it("pauses and resumes like any rule, and Pause all pauses it", () => {
    const f = fixture();
    f.keep(true);
    expect(f.scheduler.pause(HEARTBEAT_RULE_ID).state).toBe("paused");
    expect(f.scheduler.resume(HEARTBEAT_RULE_ID).state).toBe("enabled");
    expect(f.scheduler.pauseAll()).toBe(1);
    expect(f.scheduler.rule(HEARTBEAT_RULE_ID).state).toBe("paused");
  });
});

describe("when a beat goes out", () => {
  it("sends one beat in a 61.8-minute quiet gap, 50 minutes after the last request ended", () => {
    const f = fixture();
    f.keep(true);
    f.clock.now = T0 + 60 * MINUTE;
    f.request();
    expect(f.run(T0 + 60 * MINUTE + 61.8 * MINUTE)).toEqual([T0 + 110 * MINUTE]);
  });

  it("sends none in a 44.5-minute quiet gap", () => {
    const f = fixture();
    f.keep(true);
    f.clock.now = T0 + 60 * MINUTE;
    f.request();
    expect(f.run(T0 + 60 * MINUTE + 44.5 * MINUTE)).toEqual([]);
  });

  it("rests after twelve quiet beats in a row until the first mate's next turn", () => {
    const f = fixture();
    f.keep(true);
    f.request();
    const fired = f.run(T0 + 14 * 55 * MINUTE);
    expect(fired).toHaveLength(12);
    expect(f.schedules.runs(HEARTBEAT_RULE_ID).at(-1)?.found).toBe("Found: nothing needed me.");
    // Another turn: the captain asked something.
    f.request();
    expect(f.run(f.clock.now + 51 * MINUTE)).toHaveLength(1);
  });

  it("rests after a beat that read 23% of its input from the cache, until another turn", () => {
    const f = fixture();
    f.keep(true);
    f.request();
    expect(f.run(T0 + 3 * 55 * MINUTE, COLD)).toEqual([T0 + 55 * MINUTE]);
    f.request();
    expect(f.run(f.clock.now + 51 * MINUTE)).toHaveLength(1);
  });

  it("sends no quiet beat on a seat whose cache life is not known, but sends a due row", () => {
    const f = fixture("openai-codex");
    f.keep(true);
    f.request();
    expect(f.run(T0 + 3 * 55 * MINUTE)).toEqual([]);
    f.standing("p2", f.clock.now - 2 * 60 * MINUTE);
    const at = f.clock.now;
    expect(f.run(at + 2 * MINUTE)).toEqual([at + MINUTE]);
  });

  it("carries the standing work, saves each look, and sends an answered row again only once its standing time doubles", () => {
    const f = fixture("openai-codex");
    f.keep(true);
    const task = f.standing("p4", T0);
    for (const minute of [55, 119]) {
      f.clock.now = T0 + minute * MINUTE;
      f.scheduler.tick(f.clock.now);
      expect(f.beats()).toEqual([]);
    }
    const first = T0 + 120 * MINUTE;
    f.clock.now = first;
    f.scheduler.tick(first);
    const [row] = f.beats();
    if (row?.facts?.kind !== "scheduled") throw new Error("No beat went out.");
    expect(row.facts.prompt.startsWith(`${HEARTBEAT_LINE}\n\n`)).toBe(true);
    expect(row.facts.prompt).toContain(task.key);
    expect(row.facts.captainRequested).toBe(true);
    expect(f.inbox.looks.inspectionAt("p4")).toBe(first);
    f.inbox.ack([row.id]);
    f.letWait("p4");
    f.scheduler.noteDecision(turn(first, first + MINUTE, [row.id]));
    expect(f.run(T0 + 20 * 60 * MINUTE, WARM, () => f.letWait("p4"))).toEqual(
      [4, 8, 16].map((hour) => T0 + hour * 60 * MINUTE),
    );
  });

  // The captain: "how can we treat that task as not progressing, and let first mate figure out this
  // solution by itself, especially during heartbeat?" 79% of the rows in 188 past beats got no word.
  it("sends a beat every 55 minutes about a row nobody answered, until it is answered", () => {
    const f = fixture("openai-codex");
    f.keep(true);
    f.standing("p4", T0);
    const first = T0 + 120 * MINUTE;
    // Each turn takes a minute, and the next beat counts from the last one's firing.
    const beats = f.run(first + 3 * 55 * MINUTE);
    expect(beats).toEqual([0, 55, 110, 165].map((minute) => first + minute * MINUTE));
    f.letWait("p4");
    expect(f.run(T0 + 9 * 60 * MINUTE, WARM, () => f.letWait("p4"))).toEqual([
      T0 + 8 * 60 * MINUTE,
    ]);
  });

  // INF-10838: approved into the line, its crewmate idle, while batches formed without it and no
  // beat came on a seat whose cache life is not known (INF-12070).
  it("sends a beat about a change two batches formed without, by its own clock and not at each batch", () => {
    const f = fixture("openai-codex");
    f.keep(true);
    const task = f.standing("phone-time", T0);
    const batch: BatchRecord = {
      line: [
        {
          taskId: "phone-time",
          branch: "inf/phone-time",
          head: "c85a434".padEnd(40, "0"),
          title: "feat(phone): show where a task's time went",
          body: "Shows where a task's time went.",
          at: T0,
        },
      ],
      receipts: [],
      leftOut: [],
      formed: T0 + 60 * MINUTE,
    };
    f.projects.push({ id: "infinitary", name: "infinitary", batch });
    const answer = () => f.letWait("phone-time");
    expect(f.run(T0 + 3 * 60 * MINUTE, WARM, answer)).toEqual([T0 + 2 * 60 * MINUTE]);
    batch.formed = T0 + 3 * 60 * MINUTE;
    expect(f.run(T0 + 5 * 60 * MINUTE, WARM, answer)).toEqual([T0 + 4 * 60 * MINUTE]);
    expect(f.inbox.looks.inspectionAt(task.id)).toBe(T0 + 4 * 60 * MINUTE);
  });

  it("drops a beat due while the app was closed, sends none once the cache's hour ended, and none while one still waits", () => {
    const f = fixture();
    f.keep(true);
    f.request();
    f.clock.now = T0 + 3 * 60 * MINUTE;
    f.scheduler.tick(f.clock.now, { catchUp: true });
    expect(f.beats()).toEqual([]);
    expect(f.scheduler.rule(HEARTBEAT_RULE_ID).nextFire).toBe(f.clock.now + 55 * MINUTE);
    // 235 minutes after the last request its cache is long gone: no quiet beat pays a cold read.
    f.clock.now += 55 * MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.beats()).toEqual([]);
    // The first mate's next turn warms the cache again, and the quiet beat comes 50 minutes on.
    f.request();
    const warmed = f.clock.now;
    expect(f.run(warmed + 50 * MINUTE)).toEqual([warmed + 50 * MINUTE]);
    // Unhandled, a beat waits; a later tick past the next mark sends no second one, even for a due row.
    f.request();
    f.clock.now += 55 * MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.beats()).toHaveLength(1);
    f.standing("p2", f.clock.now - 2 * 60 * MINUTE);
    f.clock.now += 60 * MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.beats()).toHaveLength(1);
  });
});

describe("what a check reads", () => {
  // Once a beat is due, the scheduler asks on every tick until one goes; reading the first
  // mate's request history on each ask stalled the main process every minute (INF-11174).
  it("reads the first mate's requests only when a quiet beat could go, in every case of seat, new row, last beat and last request", () => {
    const now = T0 + 120 * MINUTE;
    let cases = 0;
    for (const seat of [CLAUDE_PROVIDER_ID, "openai-codex"])
      for (const newRow of [false, true])
        for (const beatAgo of [undefined, 54, 55])
          for (const requestAgo of [undefined, 49, 50, 57, 58]) {
            const f = fixture(seat);
            f.keep(true);
            if (beatAgo !== undefined) {
              const firedAt = now - beatAgo * MINUTE;
              f.schedules.recordFire(
                {
                  scheduleId: HEARTBEAT_RULE_ID,
                  revision: 1,
                  plannedAt: firedAt,
                  firedAt,
                  catchUp: false,
                  missed: 0,
                  prompt: HEARTBEAT_LINE,
                },
                { nextFire: firedAt + 55 * MINUTE, state: "enabled" },
                firedAt,
                () => null,
              );
              const [run] = f.schedules.runs(HEARTBEAT_RULE_ID);
              if (!run) throw new Error("The beat was not recorded.");
              f.schedules.settle(run.id, {
                delivery: "handled",
                at: firedAt + MINUTE / 2,
                tasks: [],
                cards: [],
              });
            }
            if (requestAgo !== undefined) {
              f.clock.now = now - requestAgo * MINUTE;
              f.request();
            }
            let reads = 0;
            const host = {
              schedules: f.schedules,
              usage: {
                lastReading: (taskId: string) => f.usage.lastReading(taskId),
                firstReadingAt: () => undefined,
                readingsSince: (taskId: string, since: number) => {
                  reads += 1;
                  return f.usage.readingsSince(taskId, since);
                },
              },
              tasks: f.tasks,
              inbox: f.inbox,
              waits: new IdleLadder({ tasks: f.tasks } as IdleLadderHost),
              repos: { list: () => [] },
              capacity: { plans: () => [], computers: () => [] },
            };
            const answer = heartbeatDue(heartbeatFacts(host, newRow), now);
            // docs/automation.md, "The heartbeat": 55 minutes since the last beat, then a new
            // row, or a seat whose cache lasts an hour 50 to under 58 minutes after its last
            // request; one quiet beat at most here, so none of these cases rests, and with no
            // beat yet there are no beats' requests to read.
            const beatPassed = beatAgo === undefined || beatAgo >= 55;
            const quietWindow =
              seat === CLAUDE_PROVIDER_ID &&
              requestAgo !== undefined &&
              requestAgo >= 50 &&
              requestAgo < 58;
            const label = { seat, newRow, beatAgo, requestAgo };
            expect({ ...label, read: reads > 0 }).toEqual({
              ...label,
              read: beatAgo !== undefined && beatPassed && !newRow && quietWindow,
            });
            expect({ ...label, answer }).toEqual({
              ...label,
              answer: beatPassed && (newRow || quietWindow) ? "deliver" : "wait",
            });
            cases += 1;
          }
    expect(cases).toBe(60);
  });
});
