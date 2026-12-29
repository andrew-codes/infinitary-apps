/**
 * Formal verification (bounded checks, INF-16089; outside request #422).
 * Rules, from the plan's part 1:
 * 1. "Under wait-15, a watch runs at most once in any 15 minutes, however
 *    often its answer changes."
 * 2. "No added line of a watched answer is sent to the first mate twice."
 * 3. "No watch on a sign-in looks before the time its host named."
 *
 * Each runs the real Scheduler, `lookAtAnswer`, `WatchGate`, `LookHolds`
 * and `githubLimitOf` minute by minute against a watched answer that
 * changes at chosen minutes; only the host's answer is scripted.
 */
import { describe, expect, it } from "vitest";
import { githubLimitOf } from "../forge";
import { ANSWER_CHANGED, answerChangedEvent, lookAtAnswer } from "../integrations/answerWatch";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { type ListenedEvent, Scheduler } from "./scheduler";

const MINUTE = 60_000;
const START = Date.parse("2026-12-20T10:00:00Z");
const db = openInMemoryDatabase();

const EVENT = answerChangedEvent({
  every: 1,
  reads: "",
  filters: [{ name: "path", label: "Path", required: true }],
  read: (filter) => ({ action: "read", input: { path: filter?.path ?? "" } }),
});

type Host = {
  /** The watched answer at each minute. */
  answer: (minute: number) => string;
  /** A 429 the host answers at a minute, with the seconds its retry-after names or none, or nothing. */
  limit?: (minute: number) => { retryAfterSeconds: number | null } | undefined;
};

/** One watch on one sign-in, ticked for `minutes`; what it read, when, and what it sent. */
async function watch(host: Host, burst: "wait-15" | "every", minutes: number) {
  const store = new ScheduleStore(db);
  store.clear();
  let now = START;
  const looks: number[] = [];
  const sent: { at: number; ids: string[] }[] = [];
  const listened: ListenedEvent = {
    integration: "watched",
    connection: "watched",
    name: "Watched",
    event: ANSWER_CHANGED,
    label: EVENT.label,
    every: 1,
    filters: EVENT.filters,
    ...(EVENT.checkFilter ? { checkFilter: EVENT.checkFilter } : {}),
    watch: { signIn: "sign-in", consent: () => "allowed" },
  };
  const scheduler = new Scheduler({
    store,
    notify: () => {},
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: () => listened,
      look: async (_integration, _event, cursor, filter) => {
        const minute = (now - START) / MINUTE;
        looks.push(now);
        const limited = host.limit?.(minute);
        const refusal =
          limited &&
          githubLimitOf(
            {
              status: 429,
              rateLimit: null,
              retryAfterSeconds: limited.retryAfterSeconds,
              body: '{"message":"Too many reads."}',
            },
            "GET",
            "/x",
            now,
          );
        if (refusal) throw refusal;
        return lookAtAnswer(host.answer(minute), cursor, filter);
      },
    },
  });
  const rule = scheduler.create(
    { kind: "event", integration: "watched", event: ANSWER_CHANGED, filter: { path: "/x", burst } },
    "Changed: {{events}}",
    true,
  );
  for (let minute = 1; minute <= minutes; minute++) {
    now = START + minute * MINUTE;
    scheduler.tick(now);
    await scheduler.settled();
  }
  for (const run of store.runs(rule.id, 1000).reverse())
    sent.push({ at: run.firedAt, ids: (run.events ?? []).map((event) => event.id) });
  return { looks, sent };
}

/** The answer at a minute: one more line for each change at or before it. */
function growing(changes: readonly number[]) {
  return (minute: number) =>
    JSON.stringify(
      changes.filter((at) => at <= minute).map((at, index) => ({ change: index, at })),
    );
}

/** Every set of up to `most` change minutes among minutes 2 to `last`. */
function changeSets(last: number, most: number): number[][] {
  const sets: number[][] = [[]];
  const extend = (from: number, set: number[]) => {
    if (set.length === most) return;
    for (let at = from; at <= last; at++) {
      const next = [...set, at];
      sets.push(next);
      extend(at + 1, next);
    }
  };
  extend(2, []);
  return sets;
}

describe("a watch's runs (rules 1 and 2)", () => {
  // 18 minutes of changes, up to 3 of them: 988 cases, each ticked for 40 minutes.
  const cases = changeSets(19, 3);

  it(`under wait-15, runs at most once in any 15 minutes, and sends no line twice, across ${cases.length} change sets`, async () => {
    expect(cases).toHaveLength(988);
    for (const changes of cases) {
      const { sent } = await watch({ answer: growing(changes) }, "wait-15", 40);
      for (const [index, run] of sent.entries()) {
        const next = sent[index + 1];
        if (next)
          expect(next.at - run.at, `changes at ${changes}`).toBeGreaterThanOrEqual(15 * MINUTE);
      }
      const ids = sent.flatMap((run) => run.ids);
      expect(new Set(ids).size, `changes at ${changes}`).toBe(ids.length);
      // Every change reaches the first mate within 15 minutes of the run before it.
      expect(ids.length, `changes at ${changes}`).toBe(changes.length);
    }
  });

  it("under every, runs once for each change and sends no line twice", async () => {
    for (const changes of cases) {
      const { sent } = await watch({ answer: growing(changes) }, "every", 22);
      expect(
        sent.map((run) => (run.at - START) / MINUTE),
        `changes at ${changes}`,
      ).toEqual(changes);
      const ids = sent.flatMap((run) => run.ids);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe("a host's wait (rule 3)", () => {
  // The host limits the look at minute `at`, `times` looks in a row, naming `wait` or no time.
  const waits = [null, 0.5, 1, 2, 3, 10] as const;
  const cases = [1, 2, 3, 4, 5, 6].flatMap((at) =>
    waits.flatMap((wait) => [1, 2, 3].map((times) => ({ at, wait, times }))),
  );

  it(`looks no sooner than the time named, nor than a minute doubled, across ${cases.length} limits`, async () => {
    expect(cases).toHaveLength(108);
    for (const { at, wait, times } of cases) {
      let limited = 0;
      const named: number[] = [];
      const { looks } = await watch(
        {
          answer: () => "[]",
          limit: (minute) => {
            if (minute < at || limited >= times) return undefined;
            limited += 1;
            named.push(START + minute * MINUTE);
            return { retryAfterSeconds: wait === null ? null : wait * 60 };
          },
        },
        "every",
        40,
      );
      // After the n-th limit in a row, the next look waits the named time and at least 2^(n-1) minutes.
      for (const [index, limitedAt] of named.entries()) {
        const next = looks.find((look) => look > limitedAt);
        const floor = limitedAt + Math.max(wait === null ? 0 : wait * MINUTE, 2 ** index * MINUTE);
        expect(next, `limit at ${at}, wait ${wait}, ${times} times`).toBeGreaterThanOrEqual(floor);
        // And no later than the first tick at or past it.
        expect(next).toBe(Math.ceil((floor - START) / MINUTE) * MINUTE + START);
      }
    }
  });
});
