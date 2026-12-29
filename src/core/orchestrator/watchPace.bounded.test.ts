import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HourlyLimit } from "../../../tests/helpers/hourlyLimit";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { watchedBitbucket } from "../../../tests/helpers/watchedBitbucket";
import type { WatchedRunFixture } from "../../../tests/helpers/watchedGitHub";
import {
  FIRST_RUN,
  MINUTE,
  move,
  START,
  STEP,
  type State,
  watchWorld,
} from "../../../tests/helpers/watchWorld";
import { RUN_WATCH_BOUND_MS } from "./runWatch";

/**
 * INF-18500's approved plan, part 4: the watches look as often as the host's
 * limit allows. Its rules, from the plan's words:
 *
 * 1. A round waits as long as needed for the hour to end at 80% of its
 *    limit, from every 30 seconds with room to every 5 minutes near it.
 * 2. No round begins while what the last one cost no longer fits before the
 *    reset; from the reset on every watch is read again.
 * 3. Every wake comes at any pace, and the bounds and the queue's waiting
 *    time stay right to within one gap.
 *
 * Bounded checks on the real watchers, round, gate, count and forge clients
 * against a stand-in host that counts an hour's calls: every load, limit,
 * moment and use by others named below, over one to four hours of the clocks
 * that bring the looks.
 */

const LOOK = 30_000;

type World = ReturnType<typeof watchWorld>;
type Round = { at: number; used: number; cost: number; refused: number };

/**
 * The home's two clocks: the rounds' every 30 seconds, whose timer comes up
 * to a tenth of a second late, and the minute's tick between them. `before`
 * runs before each look, with the seconds since the last.
 */
async function drive(
  w: World,
  hour: HourlyLimit,
  minutes: number,
  before: (minute: number, seconds: number) => void = () => {},
): Promise<Round[]> {
  const rounds: Round[] = [];
  let last = START;
  let spent = 0;
  const look = async (at: number, by: "rounds" | "tick") => {
    before((at - START) / MINUTE, (at - last) / 1000);
    last = at;
    const from = hour.calls;
    const turnedAway = hour.refused;
    await w.look(at, by);
    const refused = hour.refused - turnedAway;
    const cost = hour.calls - from;
    if (cost > 0 || refused > 0) rounds.push({ at, used: hour.used, cost, refused });
    spent += hour.calls - from;
  };
  for (let n = 0; n * LOOK < minutes * MINUTE; n++) {
    await look(START + n * LOOK + ((n * 37) % 100), "rounds");
    if (n % 2 === 0) await look(START + n * LOOK + 11_000, "tick");
  }
  expect(spent).toBeGreaterThan(0);
  return rounds;
}

const now = () => Date.now();

/** A world on GitHub whose round costs `points()`: one for the runs' request, the rest for the versions'. */
function onGitHub(points: () => number, limit = 5000, count = 2) {
  vi.setSystemTime(START);
  const w = watchWorld(count, { since: START });
  const hour = new HourlyLimit(limit, now, "graphql");
  w.control.limits = {
    rest: new HourlyLimit(limit, now, "core"),
    graphql: hour,
    points: (query) => (query.includes("object(") ? points() - 1 : 1),
  };
  return { w, hour };
}

function onBitbucket(count: number, limit: number | undefined) {
  vi.setSystemTime(START);
  const hour = new HourlyLimit(limit ?? 1_000_000, now, "api-repository", "bitbucket");
  const w = watchWorld(count, {
    since: START,
    forge: (runs, hearing) =>
      watchedBitbucket(
        runs,
        (fetcher) => hearing("bitbucket", "https://api.bitbucket.org/2.0", fetcher),
        hour,
        limit === undefined,
      ),
  });
  return { w, hour };
}

const gapsOf = (rounds: readonly Round[]) =>
  rounds.slice(1).map((round, at) => (round.at - (rounds[at]?.at ?? 0)) / 1000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the pace of the watches (INF-18530)", () => {
  // The plan's own numbers, for one person, the busiest record it measured, ten times that, and Bitbucket.
  it.each([
    { load: "2 points a round", cost: 2, limit: 5000, gap: [30, 30], share: [0.04, 0.06] },
    { load: "13 points a round", cost: 13, limit: 5000, gap: [30, 30], share: [0.3, 0.32] },
    { load: "130 points a round", cost: 130, limit: 5000, gap: [110, 130], share: [0.75, 0.8] },
    // GitHub names some accounts 15,000, where `gh` still stops at 5,000.
    {
      load: "130 points a round of 15,000",
      cost: 130,
      limit: 15_000,
      gap: [110, 130],
      share: [0.25, 0.267],
    },
  ])("ends GitHub's hour where the plan says at $load", async ({ cost, limit, gap, share }) => {
    const { w, hour } = onGitHub(() => cost, limit);
    const rounds = await drive(w, hour, 60);
    expect(3600 / rounds.length).toBeGreaterThanOrEqual(gap[0] as number);
    expect(3600 / rounds.length).toBeLessThanOrEqual(gap[1] as number);
    expect(hour.used / limit).toBeGreaterThanOrEqual(share[0] as number);
    expect(hour.used / limit).toBeLessThanOrEqual(share[1] as number);
    expect(hour.refused).toBe(0);
    // One pace all hour: its own calls are never taken for somebody else's.
    expect(Math.max(...gapsOf(rounds))).toBeLessThanOrEqual((gap[1] as number) + 1);
  });

  it("leaves room for what others go on spending, so the hour still ends at 80%", async () => {
    const { w, hour } = onGitHub(() => 60);
    const rounds = await drive(w, hour, 60, (_, seconds) => hour.others((2000 / 3600) * seconds));
    expect(hour.used / 5000).toBeGreaterThanOrEqual(0.75);
    expect(hour.used / 5000).toBeLessThanOrEqual(0.82);
    // Without that room the rounds go fast at first and have next to nothing left at the end.
    expect(Math.max(...gapsOf(rounds))).toBeLessThanOrEqual(151);
  });

  it("soon goes every 30 seconds where a round's other reads are unchanged, which GitHub does not count", async () => {
    const { w } = onGitHub(() => 2);
    const rest = new HourlyLimit(100, now, "core");
    if (w.control.limits) w.control.limits.rest = rest;
    const hour = w.control.limits?.graphql as HourlyLimit;
    const gaps = gapsOf(await drive(w, hour, 60));
    // The first round's reads are new and cost eight of the hundred; from the third on they are free.
    expect(Math.max(...gaps.slice(2))).toBeLessThanOrEqual(31);
    const reads = w.requests.filter(({ path }) => path !== "/graphql").length;
    expect(reads).toBeGreaterThan(100);
    expect(rest.refused).toBe(0);
  });

  it("keeps a slow round's pace for a watch that comes due while its answers are out", async () => {
    const { w, hour } = onGitHub(() => 130, 5000, 3);
    const late = w.taskIds[2] as string;
    const saved = w.tasks.get(late)?.delivery;
    seedDelivery(w.tasks, late, { runWatches: undefined, ciWatch: undefined });
    await w.look(START);
    hour.others(3_800);
    await w.look(START + 30_000);
    let answer = () => {};
    const out = new Promise<undefined>((done) => {
      answer = () => done(undefined);
    });
    const next = START + 330_000;
    w.control.refuse = () => out;
    const before = w.requests.length;
    const slow = w.look(next);
    await vi.waitFor(() => expect(w.requests.length).toBeGreaterThan(before));
    w.control.refuse = () => undefined;
    const due = next + 10_000;
    const nextRead = () => w.tasks.get(late)?.delivery?.runWatches?.[0]?.nextAt;
    seedDelivery(w.tasks, late, {
      runWatches: saved?.runWatches?.map((watch) => ({ ...watch, nextAt: due })),
    });
    await w.look(next + 30_000);
    expect(nextRead()).toBe(due);
    answer();
    await slow;
    await w.look(next + 300_000);
    expect(nextRead()).toBeGreaterThan(next + 300_000);
  });

  // "What the last rounds cost": a woken crewmate's own reads are its turn's, not the round's.
  it("goes on every 30 seconds after a wake whose turn spends 300 points at once", async () => {
    let points = 2;
    const w: World = watchWorld(1, {
      since: START,
      onWake: async () => {
        points = 300;
        await w.forge.watchedRuns?.([FIRST_RUN]);
        points = 2;
      },
    });
    const hour = new HourlyLimit(5000, now, "graphql");
    w.control.limits = {
      rest: new HourlyLimit(5000, now, "core"),
      graphql: hour,
      points: () => points,
    };
    const rounds = await drive(w, hour, 30, (minute) => {
      if (minute >= 15) move(w.runs[0] as WatchedRunFixture, "failing", 15);
    });
    expect(w.woken(w.taskIds[0] as string, "run-watch")).toHaveLength(1);
    expect(hour.used).toBeGreaterThanOrEqual(300);
    expect(rounds).toHaveLength(60);
  });

  it("paces ten pipelines on Bitbucket, read one at a time, by its 1,000 an hour", async () => {
    const { w, hour } = onBitbucket(10, 1000);
    const rounds = await drive(w, hour, 60);
    expect(3600 / rounds.length).toBeGreaterThanOrEqual(130);
    expect(3600 / rounds.length).toBeLessThanOrEqual(150);
    expect(hour.used).toBeGreaterThanOrEqual(750);
    expect(hour.used).toBeLessThanOrEqual(800);
  });

  // 5,000 is where `gh` stops, on GitHub alone (review of INF-18530).
  it("ends an hour of a Bitbucket limit above 5,000 at 80% of that limit", async () => {
    const { w, hour } = onBitbucket(40, 7500);
    await drive(w, hour, 60);
    expect(hour.refused).toBe(0);
    expect(hour.used).toBeGreaterThanOrEqual(5600);
    expect(hour.used).toBeLessThanOrEqual(6000);
  });

  it("goes every 30 seconds all hour where the host names no limit", async () => {
    const { w, hour } = onBitbucket(10, undefined);
    expect(await drive(w, hour, 60)).toHaveLength(120);
  });

  const TRIPLES = [undefined, 5, 20, 30, 45, 55] as const;
  const OTHERS: Record<string, (minute: number) => number> = {
    "nothing else": () => 0,
    "2,000 by others in minutes 20 to 30": (minute) =>
      minute >= 20 && minute < 30 ? 2000 / 600 : 0,
    "1,500 by others in minutes 40 to 50": (minute) =>
      minute >= 40 && minute < 50 ? 1500 / 600 : 0,
    "1,000 by others through the hour": () => 1000 / 3600,
  };
  // One hour a case: six in one ran past a case's time limit on hosted Linux.
  it.each(
    [1, 13, 60, 130].flatMap((cost) =>
      Object.keys(OTHERS).flatMap((others) =>
        TRIPLES.map((triple) => {
          const when = triple === undefined ? "never tripling" : `tripling at minute ${triple}`;
          return [cost, others, when, triple] as const;
        }),
      ),
    ),
  )(
    "never runs GitHub's hour out itself at %s points with %s, the watches %s",
    async (cost, others, _when, triple) => {
      let factor = 1;
      const { w, hour } = onGitHub(() => Math.max(2, cost * factor));
      const rounds = await drive(w, hour, 60, (minute, seconds) => {
        if (triple !== undefined && minute >= triple) factor = 3;
        hour.others((OTHERS[others]?.(minute) ?? 0) * seconds);
      });
      const turned = rounds.findIndex(({ refused }) => refused > 0);
      if (others === "nothing else") {
        expect(turned).toBe(-1);
        expect(hour.used).toBeLessThan(5000);
      } else if (turned !== -1) {
        // Others spent the last of it after the answer before: by that answer a round fit, and none follows it.
        const before = rounds[turned - 1] as Round;
        expect(before.used + before.cost).toBeLessThanOrEqual(5000);
        expect(rounds).toHaveLength(turned + 1);
      }
      // At least a round each five minutes, and the look that brings it.
      expect(Math.max(...gapsOf(rounds))).toBeLessThanOrEqual(330);
    },
  );

  it("never runs Bitbucket's hour out when ten pipelines become thirty midway", async () => {
    const { w, hour } = onBitbucket(30, 1000);
    const later = w.taskIds.slice(10).map((id) => {
      const watches = w.tasks.get(id)?.delivery?.runWatches ?? [];
      seedDelivery(w.tasks, id, { runWatches: [] });
      return { id, watches };
    });
    await drive(w, hour, 60, (minute) => {
      if (minute >= 30)
        for (const { id, watches } of later.splice(0))
          seedDelivery(w.tasks, id, { runWatches: watches });
    });
    expect(later).toEqual([]);
    expect(hour.refused).toBe(0);
    expect(hour.used).toBeLessThan(1000);
  });

  it.each([
    [4_800, 130],
    [4_980, 13],
    [4_997, 2],
  ])(
    "asks nothing once an answer leaves no room for a round at %s used, then reads every watch from the reset",
    async (used, cost) => {
      const { w, hour } = onGitHub(() => cost);
      const reset = hour.resetAt;
      // The first round after the others' burst still fits, and its answer is the first the app hears
      // of it. The next would be refused: no request at all, not a refusal, is what holds the rest.
      let heard = 0;
      const rounds = await drive(w, hour, 70, (minute) => {
        if (minute >= 25 && minute < 60) hour.others(Math.max(0, used - hour.used));
        if (minute >= 28 && heard === 0) heard = w.requests.length;
        if (minute >= 28 && Date.now() < reset - LOOK)
          expect(w.requests, `asked in minute ${minute}`).toHaveLength(heard);
      });
      expect(hour.refused).toBe(0);
      const back = rounds.find(({ at }) => at >= reset);
      expect((back?.at ?? 0) - reset).toBeLessThanOrEqual(LOOK + 100);
      for (const id of w.taskIds) {
        const delivery = w.tasks.get(id)?.delivery;
        expect(delivery?.ciWatch?.nextAt).toBeGreaterThan(reset + LOOK);
        expect(delivery?.runWatches?.[0]?.nextAt).toBeGreaterThan(reset + LOOK);
      }
    },
  );

  /** What each pace is brought about by, and the longest gap it leaves in seconds. */
  const PACES = [
    { pace: "30 seconds", cost: 2, others: 0, gap: 31 },
    { pace: "about 2 minutes", cost: 130, others: 0, gap: 181 },
    { pace: "5 minutes", cost: 13, others: 4_200, gap: 330 },
  ];
  it.each(PACES)(
    "sends every wake once at a pace of $pace, with the queue's wait and the bound right to a gap",
    async ({ cost, others, gap }) => {
      const { w, hour } = onGitHub(() => cost, 5000, 5);
      const [passes, fails, queued, stands, neighbour] = w.runs as [
        WatchedRunFixture,
        WatchedRunFixture,
        WatchedRunFixture,
        WatchedRunFixture,
        WatchedRunFixture,
      ];
      const steps: [number, WatchedRunFixture, State][] = [
        [0, queued, "queued"],
        [0, neighbour, "running"],
        [14, fails, "failing"],
        [23, passes, "passed"],
        [31, fails, "failed"],
        [47, queued, "running"],
        [200, queued, "passed"],
      ];
      const bad = { downFrom: 33, downTo: 34 };
      w.control.refuse = () => {
        const minute = (Date.now() - START) / MINUTE;
        return minute >= bad.downFrom && minute < bad.downTo
          ? new Response("Bad Gateway", { status: 502 })
          : undefined;
      };
      const waited: number[] = [];
      const checksWaited: number[] = [];
      const ends = new Map<string, number>();
      await drive(w, hour, 240, (minute) => {
        while ((steps[0]?.[0] ?? Number.POSITIVE_INFINITY) <= minute) {
          const [at, run, state] = steps.shift() as [number, WatchedRunFixture, State];
          move(run, state, at);
        }
        if (hour.used < others) hour.others(others - hour.used);
        const { runWatches, ciWatch } = w.tasks.get(w.taskIds[2] as string)?.delivery ?? {};
        const queue = runWatches?.[0]?.queue;
        if (minute > 60 && queue) waited.push(queue.waitedMs);
        if (minute > 60 && ciWatch?.queue) checksWaited.push(ciWatch.queue.waitedMs);
        for (const id of w.taskIds)
          if (!ends.has(id) && !w.tasks.get(id)?.delivery?.runWatches?.length)
            ends.set(id, minute * MINUTE);
      });
      const [first, second, third, fourth] = w.taskIds as [string, string, string, string];
      const broken = [expect.objectContaining({ name: "unit-tests", failedAt: STEP })];
      const failure = { name: "unit-tests", state: "failure" };
      expect(w.woken(first, "run-watch")).toMatchObject([{ outcome: "passed", jobs: [] }]);
      expect(w.woken(first, "checks-settled")).toMatchObject([
        { outcome: "finished", checks: [{ name: "unit-tests", state: "success" }] },
      ]);
      expect(w.woken(second, "run-watch")).toMatchObject([
        { outcome: "first-failure", jobs: broken },
        { outcome: "failed", jobs: broken },
      ]);
      expect(w.woken(second, "checks-settled")).toMatchObject([
        { outcome: "first-failure", checks: [failure] },
        { outcome: "finished", checks: [failure] },
      ]);
      expect(w.woken(third, "run-watch")).toMatchObject([{ outcome: "passed" }]);
      expect(w.woken(fourth, "run-watch")).toMatchObject([{ outcome: "timed-out" }]);
      expect(w.runs[3]?.id).toBe(FIRST_RUN + 3);
      expect(stands.conclusion).toBeNull();
      // 47 minutes queued behind the neighbour's run, with a minute of failed reads in the middle.
      for (const times of [waited, checksWaited]) {
        expect(Math.abs((times[0] ?? 0) - 47 * MINUTE)).toBeLessThanOrEqual(gap * 1000);
        expect(new Set(times).size).toBe(1);
      }
      const end = (ends.get(fourth) ?? 0) - RUN_WATCH_BOUND_MS;
      expect(end).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual((gap + 30) * 1000);
    },
  );
});
